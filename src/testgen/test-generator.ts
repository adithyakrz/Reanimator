/**
 * TestGenerator: writes tests/generators.ts and one tests/<function>.property.ts per exported function.
 * Generated generators call arbitraryFor with the literal descriptor, so they match the Prover's inputs.
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { BehaviorSpec, ExportedFunctionSpec, TypeDescriptor } from "../analyzer/behavior-spec.js";
import { typeKey } from "./arbitraries.js";
import { checkCompiles, type CompileDiagnostic } from "./compile-check.js";

export type { CompileDiagnostic } from "./compile-check.js";

export interface GeneratedArtifacts {
  generatorsFile: string;
  generators: Array<{ typeKey: string; exportName: string }>;
  propertyFiles: Array<{ functionName: string; file: string; propertyName: string }>;
  seed: number;
  compileDiagnostics: CompileDiagnostic[];
}

export interface GenerateOptions {
  seed: number;
  /** Runs per property; defaults to 100. */
  numRuns?: number;
}

export interface TestGenerator {
  generate(spec: BehaviorSpec, outDir: string, options: GenerateOptions): Promise<GeneratedArtifacts>;
}

const DEFAULT_NUM_RUNS = 100;
const TESTGEN_DIR = __dirname;

interface GeneratorEntry {
  typeKey: string;
  exportName: string;
  type: TypeDescriptor;
}

/** One entry per distinct typeKey, in first-seen order. */
export function collectGenerators(spec: BehaviorSpec): GeneratorEntry[] {
  const byKey = new Map<string, GeneratorEntry>();
  for (const fn of spec.functions) {
    for (const p of fn.parameters) {
      const key = typeKey(p.slot.type);
      if (!byKey.has(key)) byKey.set(key, { typeKey: key, exportName: `arb${byKey.size}`, type: p.slot.type });
    }
  }
  return [...byKey.values()];
}

/** Import specifier from `fromDir` to a module of this package, using a `.js` extension. */
function moduleSpecifier(fromDir: string, moduleName: string): string {
  const rel = path.relative(fromDir, path.join(TESTGEN_DIR, `${moduleName}.js`)).split(path.sep).join("/");
  if (path.isAbsolute(rel)) return rel;
  return rel.startsWith(".") ? rel : `./${rel}`;
}

export function renderGenerators(entries: GeneratorEntry[], testsDir: string): string {
  const lines = [
    `import type fc from "fast-check";`,
    `import type { TypeDescriptor } from ${JSON.stringify(moduleSpecifier(testsDir, "../analyzer/behavior-spec"))};`,
    `import { arbitraryFor } from ${JSON.stringify(moduleSpecifier(testsDir, "arbitraries"))};`,
    ``,
  ];
  for (const e of entries) {
    // JSON.parse keeps keys such as "__proto__" as own properties.
    const literal = JSON.stringify(JSON.stringify(e.type));
    lines.push(`// ${e.typeKey.replace(/[\r\n\u2028\u2029]/g, " ")}`);
    lines.push(
      `export const ${e.exportName}: fc.Arbitrary<unknown> = arbitraryFor(JSON.parse(${literal}) as TypeDescriptor);`,
    );
  }
  return lines.join("\n") + "\n";
}

export function renderPropertyFile(
  fn: ExportedFunctionSpec,
  propertyName: string,
  exportNames: string[],
  options: Required<GenerateOptions>,
  testsDir: string,
): string {
  const args = exportNames.length === 0 ? "fc.tuple()" : `fc.tuple(${exportNames.join(", ")})`;
  const distinct = [...new Set(exportNames)];
  const imports = distinct.length === 0 ? "" : `import { ${distinct.join(", ")} } from "./generators.js";\n`;
  return [
    `// Repeatability property for ${JSON.stringify(fn.name).replace(/[\r\n\u2028\u2029]/g, " ")}.`,
    `import fc from "fast-check";`,
    `import { sameOutcome, type CallFn } from ${JSON.stringify(moduleSpecifier(testsDir, "repeatability"))};`,
    imports + ``,
    `export const seed = ${options.seed};`,
    ``,
    `/** Runs against the Original_Version through \`call\`, which must execute in the Sandbox. */`,
    `export async function ${propertyName}(call: CallFn): Promise<void> {`,
    `  await fc.assert(`,
    `    fc.asyncProperty(${args}, async (input) => {`,
    `      const first = await call(input);`,
    `      const second = await call(input);`,
    `      return sameOutcome(first, second);`,
    `    }),`,
    `    { seed, numRuns: ${options.numRuns} },`,
    `  );`,
    `}`,
    ``,
  ].join("\n");
}

function safeName(name: string): string {
  return name.replace(/[^A-Za-z0-9_]/g, "_") || "_";
}

/** File and property names, unique per function even when sanitizing collides. */
function uniqueNames(spec: BehaviorSpec): Array<{ base: string; propertyName: string }> {
  const used = new Set<string>();
  return spec.functions.map((fn) => {
    let base = safeName(fn.name);
    for (let i = 2; used.has(base.toLowerCase()); i++) base = `${safeName(fn.name)}_${i}`;
    used.add(base.toLowerCase());
    return { base, propertyName: `repeatability_${base}` };
  });
}

export class FileTestGenerator implements TestGenerator {
  async generate(spec: BehaviorSpec, outDir: string, options: GenerateOptions): Promise<GeneratedArtifacts> {
    const resolved = { seed: options.seed, numRuns: options.numRuns ?? DEFAULT_NUM_RUNS };
    const testsDir = path.resolve(outDir, "tests");
    await mkdir(testsDir, { recursive: true });

    const entries = collectGenerators(spec);
    const exportFor = new Map(entries.map((e) => [e.typeKey, e.exportName]));
    const generatorsFile = path.join(testsDir, "generators.ts");
    await writeFile(generatorsFile, renderGenerators(entries, testsDir), "utf8");

    const names = uniqueNames(spec);
    const propertyFiles: GeneratedArtifacts["propertyFiles"] = [];
    for (const [i, fn] of spec.functions.entries()) {
      const tupleNames = fn.parameters.map((p) => exportFor.get(typeKey(p.slot.type))!);
      const file = path.join(testsDir, `${names[i].base}.property.ts`);
      await writeFile(file, renderPropertyFile(fn, names[i].propertyName, tupleNames, resolved, testsDir), "utf8");
      propertyFiles.push({ functionName: fn.name, file, propertyName: names[i].propertyName });
    }

    return {
      generatorsFile,
      generators: entries.map(({ typeKey: k, exportName }) => ({ typeKey: k, exportName })),
      propertyFiles,
      seed: options.seed,
      compileDiagnostics: checkCompiles([generatorsFile, ...propertyFiles.map((p) => p.file)]),
    };
  }
}
