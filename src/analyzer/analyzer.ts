/**
 * Analyzer: builds a BehaviorSpec for an acquired package.
 * Static analysis uses the TypeScript compiler API (parse only). Package code is never loaded here;
 * runtime export names come from Sandbox.listExports, which runs in a child process.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import ts from "typescript";
import type { AcquiredPackage } from "../package/package-source.js";
import { SandboxLoadError, type CallStyle, type ExportListing, type ModuleTarget, type Sandbox } from "../sandbox/sandbox.js";
import {
  ANALYZE_FAILURE_REASON,
  classifyAnalyzeFailure,
  failureDetail,
  readPackageContents,
  type AnalyzeFailureKind,
} from "./classify-failure.js";
import { resolveCjsEntry, type CjsEntry, type EntryFields } from "./entry.js";
import {
  writeBehaviorSpec,
  type BehaviorSpec,
  type ExportedFunctionSpec,
  type ModuleFormat,
  type TypeDescriptor,
  type TypedSlot,
} from "./behavior-spec.js";

export class PackageNotFoundError extends Error {
  constructor(public readonly packageName: string) {
    super(`Package not found: ${packageName}`);
    this.name = "PackageNotFoundError";
  }
}

export class NoTestableExportsError extends Error {
  constructor(public readonly packageName: string) {
    super(`No testable exports were found in ${packageName}`);
    this.name = "NoTestableExportsError";
  }
}

/** Analyze could not read the package for a package-side reason (native code, ESM-only, load error). */
export class AnalyzeFailedError extends Error {
  constructor(
    public readonly kind: AnalyzeFailureKind,
    public readonly reason: string,
    public readonly detail?: string,
  ) {
    super(reason);
    this.name = "AnalyzeFailedError";
  }
}

export interface SourceFile {
  path: string;
  text: string;
}

export interface Analyzer {
  analyze(pkg: AcquiredPackage, outDir: string, sandbox: Sandbox): Promise<BehaviorSpec>;
}

export interface AnalyzeSourceInput {
  files: SourceFile[];
  declarations: SourceFile[];
  runtimeExports: ExportListing;
  moduleFormat?: ModuleFormat;
}

const UNKNOWN: TypeDescriptor = { kind: "unknown" };
const UNKNOWN_SLOT: TypedSlot = { type: UNKNOWN, provenance: "unknown" };

function literalType(node: ts.LiteralTypeNode): TypeDescriptor {
  const lit = node.literal;
  switch (lit.kind) {
    case ts.SyntaxKind.StringLiteral:
    case ts.SyntaxKind.NoSubstitutionTemplateLiteral:
      return { kind: "literal", value: (lit as ts.StringLiteral).text };
    case ts.SyntaxKind.NumericLiteral:
      return { kind: "literal", value: Number((lit as ts.NumericLiteral).text) };
    case ts.SyntaxKind.TrueKeyword:
      return { kind: "literal", value: true };
    case ts.SyntaxKind.FalseKeyword:
      return { kind: "literal", value: false };
    case ts.SyntaxKind.NullKeyword:
      return { kind: "null" };
    case ts.SyntaxKind.PrefixUnaryExpression: {
      const u = lit as ts.PrefixUnaryExpression;
      if (u.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(u.operand)) {
        const n = -Number(u.operand.text);
        return Object.is(n, -0) ? { kind: "literal", value: 0 } : { kind: "literal", value: n };
      }
      return UNKNOWN;
    }
    default:
      return UNKNOWN;
  }
}

function unionType(node: ts.UnionTypeNode): TypeDescriptor {
  const members: TypeDescriptor[] = [];
  for (const m of node.types) {
    if (m.kind === ts.SyntaxKind.UndefinedKeyword || m.kind === ts.SyntaxKind.VoidKeyword) continue;
    const mapped = mapTypeNode(m);
    if (mapped.kind === "unknown") return UNKNOWN;
    if (mapped.kind === "union") members.push(...mapped.members);
    else members.push(mapped);
  }
  if (members.length === 0) return UNKNOWN;
  return members.length === 1 ? members[0]! : { kind: "union", members };
}

function propertyName(name: ts.PropertyName): string | undefined {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) return name.text;
  return undefined;
}

function objectType(node: ts.TypeLiteralNode): TypeDescriptor {
  const properties: Record<string, TypeDescriptor> = {};
  for (const member of node.members) {
    if (!ts.isPropertySignature(member)) return UNKNOWN;
    const key = propertyName(member.name);
    if (key === undefined) return UNKNOWN;
    Object.defineProperty(properties, key, {
      value: member.type ? mapTypeNode(member.type) : UNKNOWN,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return { kind: "object", properties };
}

export function mapTypeNode(node: ts.TypeNode): TypeDescriptor {
  switch (node.kind) {
    case ts.SyntaxKind.StringKeyword:
      return { kind: "string" };
    case ts.SyntaxKind.NumberKeyword:
      return { kind: "number" };
    case ts.SyntaxKind.BooleanKeyword:
      return { kind: "boolean" };
    case ts.SyntaxKind.NullKeyword:
      return { kind: "null" };
    default:
  }
  if (ts.isParenthesizedTypeNode(node)) return mapTypeNode(node.type);
  if (ts.isLiteralTypeNode(node)) return literalType(node);
  if (ts.isArrayTypeNode(node)) return { kind: "array", element: mapTypeNode(node.elementType) };
  if (ts.isTypeReferenceNode(node) && ts.isIdentifier(node.typeName) && node.typeName.text === "Array") {
    const arg = node.typeArguments?.length === 1 ? node.typeArguments[0]! : undefined;
    return { kind: "array", element: arg ? mapTypeNode(arg) : UNKNOWN };
  }
  if (ts.isTypeLiteralNode(node)) return objectType(node);
  if (ts.isUnionTypeNode(node)) return unionType(node);
  return UNKNOWN;
}

function declaredSlot(node: ts.TypeNode | undefined): TypedSlot | undefined {
  if (!node) return undefined;
  const type = mapTypeNode(node);
  return { type, provenance: type.kind === "unknown" ? "unknown" : "declared" };
}

function sameType(a: TypeDescriptor, b: TypeDescriptor): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function inferArray(node: ts.ArrayLiteralExpression): TypeDescriptor {
  const types = node.elements.map(inferFromExpression);
  const first = types[0];
  if (first === undefined || first.kind === "unknown" || !types.every((t) => sameType(t, first))) {
    return { kind: "array", element: UNKNOWN };
  }
  return { kind: "array", element: first };
}

function inferObject(node: ts.ObjectLiteralExpression): TypeDescriptor {
  const properties: Record<string, TypeDescriptor> = {};
  for (const prop of node.properties) {
    if (!ts.isPropertyAssignment(prop)) return UNKNOWN;
    const key = propertyName(prop.name);
    if (key === undefined) return UNKNOWN;
    Object.defineProperty(properties, key, {
      value: inferFromExpression(prop.initializer),
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return { kind: "object", properties };
}

function inferFromExpression(e: ts.Expression): TypeDescriptor {
  if (ts.isStringLiteralLike(e)) return { kind: "string" };
  if (ts.isNumericLiteral(e)) return { kind: "number" };
  if (ts.isPrefixUnaryExpression(e) && ts.isNumericLiteral(e.operand)) return { kind: "number" };
  if (e.kind === ts.SyntaxKind.TrueKeyword || e.kind === ts.SyntaxKind.FalseKeyword) return { kind: "boolean" };
  if (e.kind === ts.SyntaxKind.NullKeyword) return { kind: "null" };
  if (ts.isArrayLiteralExpression(e)) return inferArray(e);
  if (ts.isObjectLiteralExpression(e)) return inferObject(e);
  return UNKNOWN;
}

function inferredSlot(type: TypeDescriptor | undefined): TypedSlot | undefined {
  return type && type.kind !== "unknown" ? { type, provenance: "inferred" } : undefined;
}

function jsDocParamType(p: ts.ParameterDeclaration): TypeDescriptor | undefined {
  const tag = ts.getJSDocParameterTags(p).find((t) => t.typeExpression !== undefined);
  return tag?.typeExpression ? mapTypeNode(tag.typeExpression.type) : undefined;
}

type FunctionLike = ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression | ts.FunctionTypeNode;

function isFunctionLike(n: ts.Node | undefined): n is ts.ArrowFunction | ts.FunctionExpression {
  return n !== undefined && (ts.isArrowFunction(n) || ts.isFunctionExpression(n));
}

function parameterSlot(p: ts.ParameterDeclaration): TypedSlot {
  return (
    declaredSlot(p.type) ??
    inferredSlot(jsDocParamType(p)) ??
    inferredSlot(p.initializer ? inferFromExpression(p.initializer) : undefined) ??
    UNKNOWN_SLOT
  );
}

function returnSlot(fn: FunctionLike): TypedSlot {
  const declared = declaredSlot(fn.type);
  if (declared) return declared;
  const tag = ts.isFunctionTypeNode(fn) ? undefined : ts.getJSDocReturnType(fn);
  return inferredSlot(tag ? mapTypeNode(tag) : undefined) ?? UNKNOWN_SLOT;
}

function toSpec(name: string, fn: FunctionLike, moduleFormat: ModuleFormat): ExportedFunctionSpec {
  return {
    name,
    moduleFormat,
    parameters: fn.parameters.map((p, i) => ({
      name: ts.isIdentifier(p.name) ? p.name.text : `arg${i}`,
      slot: parameterSlot(p),
    })),
    returnType: returnSlot(fn),
  };
}

interface FunctionTable {
  functions: Map<string, FunctionLike>;
  aliases: Map<string, string>;
}

function emptyTable(): FunctionTable {
  return { functions: new Map(), aliases: new Map() };
}

function setFirst<V>(map: Map<string, V>, key: string, value: V): void {
  if (!map.has(key)) map.set(key, value);
}

function hasModifier(n: ts.Node, kind: ts.SyntaxKind): boolean {
  return ts.canHaveModifiers(n) && (ts.getModifiers(n)?.some((m) => m.kind === kind) ?? false);
}

function bindValue(table: FunctionTable, name: string, value: ts.Expression): void {
  if (isFunctionLike(value)) setFirst(table.functions, name, value);
  else if (ts.isIdentifier(value)) setFirst(table.aliases, name, value.text);
}

function collectVariable(table: FunctionTable, stmt: ts.VariableStatement): void {
  for (const d of stmt.declarationList.declarations) {
    if (!ts.isIdentifier(d.name)) continue;
    if (d.type && ts.isFunctionTypeNode(d.type)) setFirst(table.functions, d.name.text, d.type);
    else if (isFunctionLike(d.initializer)) setFirst(table.functions, d.name.text, d.initializer);
  }
}

function collectExportAssignment(table: FunctionTable, node: ts.ExportAssignment): void {
  bindValue(table, "default", node.expression);
}

function collectExportDeclaration(table: FunctionTable, node: ts.ExportDeclaration): void {
  if (node.moduleSpecifier || !node.exportClause || !ts.isNamedExports(node.exportClause)) return;
  for (const el of node.exportClause.elements) {
    setFirst(table.aliases, el.name.text, (el.propertyName ?? el.name).text);
  }
}

function collectObjectLiteral(table: FunctionTable, obj: ts.ObjectLiteralExpression): void {
  for (const prop of obj.properties) {
    if (ts.isShorthandPropertyAssignment(prop)) setFirst(table.aliases, prop.name.text, prop.name.text);
    else if (ts.isPropertyAssignment(prop)) {
      const key = propertyName(prop.name);
      if (key !== undefined) bindValue(table, key, prop.initializer);
    }
  }
}

function exportsTarget(left: ts.Expression): "module" | string | undefined {
  if (!ts.isPropertyAccessExpression(left)) return undefined;
  const text = left.expression.getText();
  if (text === "module" && left.name.text === "exports") return "module";
  if (text === "exports" || text === "module.exports") return left.name.text;
  return undefined;
}

function collectAssignment(table: FunctionTable, stmt: ts.ExpressionStatement): void {
  const e = stmt.expression;
  if (!ts.isBinaryExpression(e) || e.operatorToken.kind !== ts.SyntaxKind.EqualsToken) return;
  const target = exportsTarget(e.left);
  if (target === undefined) return;
  if (target === "module") {
    if (ts.isObjectLiteralExpression(e.right)) collectObjectLiteral(table, e.right);
    else bindValue(table, "default", e.right);
  } else bindValue(table, target, e.right);
}

function collectStatement(table: FunctionTable, stmt: ts.Statement): void {
  if (ts.isFunctionDeclaration(stmt)) {
    const name = stmt.name?.text ?? (hasModifier(stmt, ts.SyntaxKind.DefaultKeyword) ? "default" : undefined);
    if (name !== undefined) setFirst(table.functions, name, stmt);
    if (stmt.name && hasModifier(stmt, ts.SyntaxKind.DefaultKeyword)) setFirst(table.aliases, "default", stmt.name.text);
  } else if (ts.isVariableStatement(stmt)) collectVariable(table, stmt);
  else if (ts.isExportAssignment(stmt)) collectExportAssignment(table, stmt);
  else if (ts.isExportDeclaration(stmt)) collectExportDeclaration(table, stmt);
  else if (ts.isExpressionStatement(stmt)) collectAssignment(table, stmt);
}

function scriptKindFor(file: string): ts.ScriptKind {
  return /\.(c|m)?tsx?$/.test(file) ? ts.ScriptKind.TS : ts.ScriptKind.JS;
}

function parseFile(file: SourceFile): ts.SourceFile {
  return ts.createSourceFile(file.path, file.text, ts.ScriptTarget.ES2022, true, scriptKindFor(file.path));
}

function buildTable(files: SourceFile[]): FunctionTable {
  const table = emptyTable();
  for (const file of files) {
    for (const stmt of parseFile(file).statements) collectStatement(table, stmt);
  }
  return table;
}

function lookup(table: FunctionTable, name: string): FunctionLike | undefined {
  let current = name;
  for (let depth = 0; depth < 10; depth++) {
    const fn = table.functions.get(current);
    if (fn) return fn;
    const next = table.aliases.get(current);
    if (next === undefined || next === current) return undefined;
    current = next;
  }
  return undefined;
}

export function runtimeFunctionNames(listing: ExportListing): string[] {
  const names = new Set(listing.functionNames);
  if (listing.defaultIsFunction) names.add("default");
  return [...names];
}

export function listedCallStyle(listing: ExportListing, name: string): CallStyle {
  const styles = listing.callStyles;
  return styles !== undefined && Object.hasOwn(styles, name) && styles[name] === "construct" ? "construct" : "call";
}

export function withCallStyles(functions: ExportedFunctionSpec[], listing: ExportListing): ExportedFunctionSpec[] {
  return functions.map((fn) => ({ ...fn, callStyle: listedCallStyle(listing, fn.name) }));
}

export function analyzeSource(input: AnalyzeSourceInput): ExportedFunctionSpec[] {
  const format = input.moduleFormat ?? "commonjs";
  const declared = buildTable(input.declarations);
  const source = buildTable(input.files);
  return runtimeFunctionNames(input.runtimeExports).map((name) => {
    const fn = lookup(declared, name) ?? lookup(source, name);
    if (fn) return toSpec(name, fn, format);
    return { name, moduleFormat: format, parameters: [], returnType: UNKNOWN_SLOT };
  });
}

interface PackageJsonFields {
  name?: string;
  version?: string;
  main?: string;
  type?: string;
  exports?: unknown;
  types?: string;
  typings?: string;
}

async function readJson(file: string): Promise<PackageJsonFields | undefined> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as PackageJsonFields;
  } catch {
    return undefined;
  }
}

async function readText(file: string): Promise<string | undefined> {
  try {
    return await readFile(file, "utf8");
  } catch {
    return undefined;
  }
}

export function detectModuleFormat(pkg: PackageJsonFields): ModuleFormat {
  return pkg.type === "module" || /\.mjs$/.test(pkg.main ?? "") ? "esm" : "commonjs";
}

const CANDIDATE_SUFFIXES = ["", ".js", ".cjs", ".mjs", ".ts", "/index.js", "/index.cjs", "/index.mjs"];

export async function resolveFile(base: string): Promise<string | undefined> {
  for (const suffix of CANDIDATE_SUFFIXES) {
    const candidate = base + suffix;
    const text = await readText(candidate);
    // A directory read fails, so only real files resolve.
    if (text !== undefined) return candidate;
  }
  return undefined;
}

export function relativeSpecifiers(file: SourceFile): string[] {
  const found: string[] = [];
  const visit = (n: ts.Node): void => {
    if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier && ts.isStringLiteral(n.moduleSpecifier)) {
      found.push(n.moduleSpecifier.text);
    } else if (
      ts.isCallExpression(n) &&
      ts.isIdentifier(n.expression) &&
      n.expression.text === "require" &&
      n.arguments.length === 1 &&
      ts.isStringLiteralLike(n.arguments[0]!)
    ) {
      found.push((n.arguments[0] as ts.StringLiteralLike).text);
    }
    ts.forEachChild(n, visit);
  };
  visit(parseFile(file));
  return found.filter((s) => s.startsWith("./") || s.startsWith("../"));
}

const MAX_SOURCE_FILES = 100;

async function collectReachable(entry: string, root: string): Promise<SourceFile[]> {
  const files: SourceFile[] = [];
  const seen = new Set<string>();
  const queue = [entry];
  while (queue.length > 0 && files.length < MAX_SOURCE_FILES) {
    const resolved = await resolveFile(queue.shift()!);
    if (!resolved || seen.has(resolved) || !isInside(root, resolved)) continue;
    seen.add(resolved);
    const text = (await readText(resolved)) ?? "";
    const file = { path: resolved, text };
    files.push(file);
    for (const spec of relativeSpecifiers(file)) queue.push(path.resolve(path.dirname(resolved), spec));
  }
  return files;
}

function isInside(root: string, file: string): boolean {
  const rel = path.relative(root, file);
  return !rel.startsWith("..") && !path.isAbsolute(rel);
}

async function readDeclarations(pkg: PackageJsonFields, packageDir: string): Promise<SourceFile[]> {
  const ref = pkg.types ?? pkg.typings;
  if (!ref) return [];
  const file = path.resolve(packageDir, ref);
  if (!isInside(packageDir, file)) return [];
  const text = await readText(file);
  return text === undefined ? [] : [{ path: file, text }];
}

/** The base path of the CommonJS entry (before extension probing), or undefined for ESM-only packages. */
export function cjsEntryBase(packageDir: string, entry: CjsEntry): string | undefined {
  return entry.kind === "cjs" ? path.resolve(packageDir, entry.file) : undefined;
}

export async function resolveCjsEntryPath(packageDir: string, pkg: EntryFields): Promise<string | undefined> {
  const base = cjsEntryBase(packageDir, resolveCjsEntry(pkg));
  if (base === undefined) return undefined;
  return (await resolveFile(base)) ?? base;
}

async function loadFailure(error: SandboxLoadError, packageDir: string): Promise<AnalyzeFailedError> {
  const evidence = { name: error.name, message: error.message, code: error.code, stack: error.childStack };
  const kind = classifyAnalyzeFailure(evidence, await readPackageContents(packageDir));
  return new AnalyzeFailedError(kind, ANALYZE_FAILURE_REASON[kind], failureDetail({ ...evidence, stderr: error.stderr }));
}

async function listRuntimeExports(sandbox: Sandbox, target: ModuleTarget, packageDir: string): Promise<ExportListing> {
  try {
    return await sandbox.listExports(target);
  } catch (e) {
    if (e instanceof SandboxLoadError) throw await loadFailure(e, packageDir);
    throw e;
  }
}

function esmOnlyFailure(json: PackageJsonFields): AnalyzeFailedError {
  const fields = { type: json.type, main: json.main, exports: json.exports };
  const detail = `No CommonJS entry point in package.json: ${JSON.stringify(fields, null, 2)}`;
  return new AnalyzeFailedError("esm-only", ANALYZE_FAILURE_REASON["esm-only"], detail);
}

export function createAnalyzer(): Analyzer {
  return {
    async analyze(pkg, outDir, sandbox) {
      const json = await readJson(path.join(pkg.packageDir, "package.json"));
      if (!json) throw new PackageNotFoundError(pkg.name);
      const format: ModuleFormat = "commonjs";
      const entryBase = cjsEntryBase(pkg.packageDir, resolveCjsEntry(json));
      if (entryBase === undefined) throw esmOnlyFailure(json);
      const entry = (await resolveFile(entryBase)) ?? entryBase;
      const target: ModuleTarget = { kind: "cjs", entryPath: entry };
      const runtimeExports = await listRuntimeExports(sandbox, target, pkg.packageDir);
      const analyzed = analyzeSource({
        files: await collectReachable(entryBase, pkg.packageDir),
        declarations: await readDeclarations(json, pkg.packageDir),
        runtimeExports,
        moduleFormat: format,
      });
      const functions = withCallStyles(analyzed, runtimeExports);
      if (functions.length === 0) throw new NoTestableExportsError(pkg.name);
      const spec: BehaviorSpec = {
        schemaVersion: 1,
        package: { name: pkg.name, version: pkg.version },
        moduleFormat: format,
        functions,
      };
      await writeBehaviorSpec(spec, outDir);
      return spec;
    },
  };
}

export const analyzer: Analyzer = createAnalyzer();
