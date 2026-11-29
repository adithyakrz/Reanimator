import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { resolveCjsEntryPath } from "../analyzer/analyzer.js";
import { hasCommonJsEntry } from "../analyzer/entry.js";
import { packageDirFor, type AcquiredPackage } from "../package/package-source.js";
import type { ModuleTarget, Sandbox } from "../sandbox/sandbox.js";
import { diffExportNames, generateEsmWrapper } from "./esm-wrapper.js";
import { diffTrees, hashTree, type FileHashMap, type PatchSummary } from "./tree-diff.js";

export { generateEsmWrapper, diffExportNames };

export interface PackageJson {
  name?: string;
  version?: string;
  type?: string;
  main?: string;
  module?: string;
  exports?: unknown;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  [key: string]: unknown;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function hasCondition(value: unknown, condition: string): boolean {
  if (Array.isArray(value)) return value.some((v) => hasCondition(v, condition));
  if (!isRecord(value)) return false;
  return Object.entries(value).some(([k, v]) => k === condition || (!k.startsWith(".") && hasCondition(v, condition)));
}

export function isDualPackage(pkgJson: PackageJson): boolean {
  const exp = pkgJson.exports;
  if (!isRecord(exp)) return Array.isArray(exp) && hasCondition(exp, "import") && hasCondition(exp, "require");
  const root = Object.keys(exp).some((k) => k.startsWith(".")) ? exp["."] : exp;
  return hasCondition(root, "import") && hasCondition(root, "require");
}

const ESM_ENTRY = "esm/index.mjs";

const toRelativeSpecifier = (file: string): string => `./${file.replace(/\\/g, "/").replace(/^\.\//, "")}`;

export function typesFileOf(pkgJson: PackageJson): string | undefined {
  const types = typeof pkgJson.types === "string" && pkgJson.types !== "" ? pkgJson.types : pkgJson.typings;
  return typeof types === "string" && types !== "" ? toRelativeSpecifier(types) : undefined;
}

// A "files" allow-list would otherwise leave the new ESM entry out of `npm pack`.
function withEsmInFiles(files: unknown): unknown {
  return Array.isArray(files) && !files.includes(ESM_ENTRY) ? [...files, ESM_ENTRY] : files;
}

export function patchPackageJson(pkgJson: PackageJson, mainFile: string): PackageJson {
  const types = typesFileOf(pkgJson);
  const conditions = { import: `./${ESM_ENTRY}`, require: toRelativeSpecifier(mainFile) };
  const patched: PackageJson = {
    ...pkgJson,
    module: `./${ESM_ENTRY}`,
    exports: {
      ".": types === undefined ? conditions : { types, ...conditions },
      "./package.json": "./package.json",
      "./*": "./*",
    },
  };
  if (pkgJson.files !== undefined) patched.files = withEsmInFiles(pkgJson.files);
  return patched;
}

export type PatchResult =
  | { status: "patched"; patched: AcquiredPackage; summary: PatchSummary }
  | { status: "no-patch"; reason: "already-dual" }
  | { status: "failed"; reason: "missing-exports"; missingNames: string[] }
  | { status: "failed"; reason: "unsupported-format"; detail: string; format?: "esm-only" };

export interface Patcher {
  patch(original: AcquiredPackage, jobDir: string, sandbox: Sandbox): Promise<PatchResult>;
}

/** The Original_Version changed while patching. This is a Reanimator bug, not a package problem. */
export class OriginalModifiedError extends Error {
  constructor(public readonly changed: PatchSummary) {
    super("Internal error: the Original_Version was modified during patching");
    this.name = "OriginalModifiedError";
  }
}

const PATCHED_DIR = "patched";
const SUMMARY_FILE = "patch-summary.json";

const toPosix = (p: string): string => p.split(path.sep).join("/");

const isEmptyDiff = (d: PatchSummary): boolean => d.added.length + d.modified.length + d.removed.length === 0;

async function readPackageJson(packageDir: string): Promise<PackageJson> {
  return JSON.parse(await readFile(path.join(packageDir, "package.json"), "utf8")) as PackageJson;
}

/** Uses the same CommonJS entry rule as the Analyzer, so both steps agree on what counts as ESM-only. */
export function classifyForPatch(pkgJson: PackageJson): PatchResult | undefined {
  if (isDualPackage(pkgJson)) return { status: "no-patch", reason: "already-dual" };
  if (!hasCommonJsEntry(pkgJson)) {
    return {
      status: "failed",
      reason: "unsupported-format",
      detail: "package is ESM-only; the patch covers CommonJS-only packages",
      format: "esm-only",
    };
  }
  return undefined;
}

async function writePatchedFiles(
  patchedDir: string,
  pkgJson: PackageJson,
  entry: string,
  exportNames: string[],
): Promise<void> {
  const esmDir = path.join(patchedDir, "esm");
  await mkdir(esmDir, { recursive: true });
  const wrapper = generateEsmWrapper(exportNames, toPosix(path.relative(esmDir, entry)));
  await writeFile(path.join(esmDir, "index.mjs"), wrapper);
  const patched = patchPackageJson(pkgJson, toPosix(path.relative(patchedDir, entry)));
  await writeFile(path.join(patchedDir, "package.json"), JSON.stringify(patched, null, 2) + "\n");
}

async function patchCopy(
  original: AcquiredPackage,
  jobDir: string,
  sandbox: Sandbox,
  pkgJson: PackageJson,
  before: FileHashMap,
): Promise<PatchResult> {
  const patchedRoot = path.join(jobDir, PATCHED_DIR);
  await rm(patchedRoot, { recursive: true, force: true });
  await cp(original.installRoot, patchedRoot, { recursive: true });
  const patchedDir = packageDirFor(patchedRoot, original.name);

  const originalEntry = await resolveCjsEntryPath(original.packageDir, pkgJson);
  if (originalEntry === undefined) return classifyForPatch(pkgJson) as PatchResult;
  const relEntry = path.relative(original.packageDir, originalEntry);
  const originalTarget: ModuleTarget = { kind: "cjs", entryPath: originalEntry };
  const originalExports = await sandbox.listExports(originalTarget);

  await writePatchedFiles(patchedDir, pkgJson, path.join(patchedDir, relEntry), originalExports.names);

  const esmTarget: ModuleTarget = { kind: "esm", entryPath: path.join(patchedDir, "esm", "index.mjs") };
  // A wrapper that cannot be loaded exports nothing, so every original name is reported missing.
  const esmNames = await sandbox.listExports(esmTarget).then((l) => l.names, () => [] as string[]);
  const missingNames = diffExportNames(originalExports.names, esmNames);
  if (missingNames.length > 0) return { status: "failed", reason: "missing-exports", missingNames };

  const summary = diffTrees(before, await hashTree(patchedRoot));
  await writeFile(path.join(jobDir, SUMMARY_FILE), JSON.stringify(summary, null, 2) + "\n");
  const patched: AcquiredPackage = { ...original, installRoot: patchedRoot, packageDir: patchedDir };
  return { status: "patched", patched, summary };
}

export function createPatcher(): Patcher {
  return {
    async patch(original, jobDir, sandbox) {
      const pkgJson = await readPackageJson(original.packageDir);
      const early = classifyForPatch(pkgJson);
      if (early) return early;

      const before = await hashTree(original.installRoot);
      await mkdir(jobDir, { recursive: true });
      const result = await patchCopy(original, jobDir, sandbox, pkgJson, before);
      const changed = diffTrees(before, await hashTree(original.installRoot));
      if (!isEmptyDiff(changed)) throw new OriginalModifiedError(changed);
      return result;
    },
  };
}
