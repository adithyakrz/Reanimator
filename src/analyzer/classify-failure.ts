/** Classifies why Analyze could not read a package, from the error and the installed package contents. */
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { hasCommonJsEntry, type EntryFields } from "./entry.js";

export type AnalyzeFailureKind = "native-addon" | "esm-only" | "no-testable-exports" | "not-found" | "load-failed";

export interface FailureEvidence {
  name?: string;
  message: string;
  code?: string;
  stack?: string;
}

export interface ManifestFields extends EntryFields {
  gypfile?: unknown;
  dependencies?: unknown;
  optionalDependencies?: unknown;
  peerDependencies?: unknown;
}

export interface PackageContents {
  packageJson?: ManifestFields;
  /** Paths relative to the package directory, with forward slashes. */
  files: readonly string[];
}

const NATIVE_DEPENDENCIES = [
  "bindings",
  "node-gyp-build",
  "prebuild-install",
  "node-addon-api",
  "nan",
  "node-pre-gyp",
  "@mapbox/node-pre-gyp",
  "cmake-js",
];

const NATIVE_MESSAGES = [
  /Could not locate the bindings file/i,
  /was compiled against a different Node\.js version/i,
  /No native build was found/i,
  /\.node(?=$|['"`\s):,])/m,
  /invalid ELF header|is not a valid Win32 application|mach-o/i,
];

const ESM_MESSAGES = [/ERR_REQUIRE_ESM/, /require\(\) of ES Module/i, /Must use import to load ES Module/i];

const textOf = (e: FailureEvidence): string => [e.message, e.stack ?? ""].join("\n");

export function isEsmError(e: FailureEvidence): boolean {
  return e.code === "ERR_REQUIRE_ESM" || ESM_MESSAGES.some((re) => re.test(textOf(e)));
}

export function hasNativeErrorSignal(e: FailureEvidence): boolean {
  return e.code === "ERR_DLOPEN_FAILED" || NATIVE_MESSAGES.some((re) => re.test(textOf(e)));
}

function dependencyNames(pkg: ManifestFields): string[] {
  const groups = [pkg.dependencies, pkg.optionalDependencies, pkg.peerDependencies];
  return groups.flatMap((g) => (typeof g === "object" && g !== null && !Array.isArray(g) ? Object.keys(g) : []));
}

export function hasNativeContents(contents: PackageContents): boolean {
  const pkg = contents.packageJson;
  if (pkg?.gypfile === true) return true;
  if (contents.files.some((f) => f === "binding.gyp" || f.endsWith("/binding.gyp") || f.endsWith(".node"))) return true;
  return pkg !== undefined && dependencyNames(pkg).some((name) => NATIVE_DEPENDENCIES.includes(name));
}

export function classifyAnalyzeFailure(error: FailureEvidence, contents: PackageContents): AnalyzeFailureKind {
  if (error.name === "PackageNotFoundError" || error.name === "NpmPackageNotFoundError") return "not-found";
  if (error.name === "NoTestableExportsError") return "no-testable-exports";
  if (isEsmError(error)) return "esm-only";
  if (hasNativeErrorSignal(error)) return "native-addon";
  if (contents.packageJson !== undefined && !hasCommonJsEntry(contents.packageJson)) return "esm-only";
  if (hasNativeContents(contents)) return "native-addon";
  return "load-failed";
}

export const ANALYZE_FAILURE_REASON: Readonly<Record<AnalyzeFailureKind, string>> = {
  "native-addon": "The package contains native code (a compiled Node.js addon) and can't be analyzed.",
  "esm-only": "The package is already ESM-only: it has no CommonJS entry point, so there is nothing to patch.",
  "no-testable-exports": "No testable exports were found in the package.",
  "not-found": "The package was not found.",
  "load-failed": "The package could not be loaded in the sandbox, so its exports could not be read.",
};

export function failureDetail(e: FailureEvidence & { stderr?: string }): string {
  const head = e.stack !== undefined && e.stack.includes(e.message) ? e.stack : [e.message, e.stack].filter(Boolean).join("\n");
  const code = e.code === undefined || head.includes(e.code) ? "" : `\ncode: ${e.code}`;
  const stderr = e.stderr === undefined || e.stderr.trim() === "" ? "" : `\n\nstderr:\n${e.stderr.trim()}`;
  return `${head}${code}${stderr}`;
}

const MAX_LISTED_FILES = 5000;
const MAX_DEPTH = 8;

async function listFiles(root: string): Promise<string[]> {
  const found: string[] = [];
  const queue: { dir: string; depth: number }[] = [{ dir: root, depth: 0 }];
  while (queue.length > 0 && found.length < MAX_LISTED_FILES) {
    const { dir, depth } = queue.shift()!;
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory() && entry.name !== "node_modules" && depth < MAX_DEPTH) queue.push({ dir: full, depth: depth + 1 });
      else if (entry.isFile()) found.push(path.relative(root, full).split(path.sep).join("/"));
    }
  }
  return found;
}

/** Reads file names and package.json only. No package code is loaded. */
export async function readPackageContents(packageDir: string): Promise<PackageContents> {
  const text = await readFile(path.join(packageDir, "package.json"), "utf8").catch(() => undefined);
  let packageJson: ManifestFields | undefined;
  try {
    packageJson = text === undefined ? undefined : (JSON.parse(text) as ManifestFields);
  } catch {
    packageJson = undefined;
  }
  const files = await listFiles(packageDir);
  return packageJson === undefined ? { files } : { packageJson, files };
}
