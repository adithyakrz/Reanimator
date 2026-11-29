/**
 * Deliverable: the packed patched package (<name>-<version>-reanimated.tgz) and patch.diff in the job folder.
 * npm pack runs only through Sandbox.runNpm, which adds --ignore-scripts, so no lifecycle script runs.
 */
import { readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { AcquiredPackage } from "../package/package-source.js";
import type { Sandbox } from "../sandbox/sandbox.js";
import type { PatchSummary } from "./tree-diff.js";
import { unifiedDiff, type DiffFile } from "./unified-diff.js";

export const DIFF_FILE = "patch.diff";
const REQUIRED_IN_TARBALL = ["package.json", "esm/index.mjs"];

export interface DeliverableFile {
  file: string;
  path: string;
  bytes: number;
}

export interface Deliverable {
  tarball: DeliverableFile | null;
  diff: DeliverableFile | null;
  summary: PatchSummary;
  packageRoot: string;
  typesCondition: boolean;
  unavailableReason?: string;
}

const toPosix = (p: string): string => p.split(path.sep).join("/");

export function tarballFileName(name: string, version: string): string {
  const flat = name.replace(/^@/, "").replace(/\//g, "-");
  const safe = `${flat}-${version}`.replace(/[^A-Za-z0-9._-]/g, "_").replace(/^\.+/, "_");
  return `${safe}-reanimated.tgz`;
}

export function packageRootLabel(name: string): string {
  return ["patched", "node_modules", ...name.split("/")].join("/");
}

export function packArgs(packageRoot: string, jobDir: string): string[] {
  const destination = toPosix(path.relative(packageRoot, jobDir)) || ".";
  return ["pack", "--json", "--pack-destination", destination];
}

interface PackEntry {
  filename: string;
  files: string[];
}

function jsonArray(stdout: string): unknown {
  const start = stdout.indexOf("[");
  const end = stdout.lastIndexOf("]");
  if (start < 0 || end < start) throw new Error("npm pack printed no JSON result");
  return JSON.parse(stdout.slice(start, end + 1));
}

export function parsePackOutput(stdout: string): PackEntry {
  const first = (jsonArray(stdout) as { filename?: unknown; files?: { path?: unknown }[] }[])[0];
  if (typeof first?.filename !== "string" || first.filename === "") throw new Error("npm pack did not report a file name");
  const files = (first.files ?? []).map((f) => f.path).filter((p): p is string => typeof p === "string");
  return { filename: first.filename.replace(/^@/, "").replace(/[\\/]/g, "-"), files };
}

export function missingFromPack(files: readonly string[]): string[] {
  return REQUIRED_IN_TARBALL.filter((f) => !files.includes(f));
}

export function relativeToPackage(summary: PatchSummary, name: string): PatchSummary {
  const prefix = `node_modules/${name}/`;
  const strip = (paths: string[]): string[] => paths.filter((p) => p.startsWith(prefix)).map((p) => p.slice(prefix.length));
  return { added: strip(summary.added), modified: strip(summary.modified), removed: strip(summary.removed) };
}

const firstLine = (text: string): string => text.trim().split(/\r?\n/)[0] ?? "";

async function fileInfo(file: string): Promise<DeliverableFile> {
  return { file: path.basename(file), path: file, bytes: (await stat(file)).size };
}

export async function packPatched(sandbox: Sandbox, patched: AcquiredPackage, jobDir: string): Promise<DeliverableFile> {
  const result = await sandbox.runNpm(packArgs(patched.packageDir, jobDir), patched.packageDir);
  if (result.terminatedBy === "overall-timeout") throw new Error("npm pack timed out");
  if (result.exitCode !== 0) throw new Error(firstLine(result.stderr) || `npm pack exited with code ${result.exitCode}`);
  const packed = parsePackOutput(result.stdout);
  const missing = missingFromPack(packed.files);
  if (missing.length > 0) throw new Error(`the packed tarball is missing ${missing.join(", ")}`);
  const target = path.join(jobDir, tarballFileName(patched.name, patched.version));
  await rm(target, { force: true });
  await rename(path.join(jobDir, packed.filename), target);
  return fileInfo(target);
}

const readOrNull = (file: string): Promise<Uint8Array | null> => readFile(file).catch(() => null);

export async function writePatchDiff(
  original: AcquiredPackage,
  patched: AcquiredPackage,
  jobDir: string,
  summary: PatchSummary,
): Promise<DeliverableFile> {
  const paths = [...summary.added, ...summary.modified, ...summary.removed].sort();
  const files: DiffFile[] = await Promise.all(
    paths.map(async (p) => ({
      path: p,
      before: summary.added.includes(p) ? null : await readOrNull(path.join(original.packageDir, p)),
      after: summary.removed.includes(p) ? null : await readOrNull(path.join(patched.packageDir, p)),
    })),
  );
  const target = path.join(jobDir, DIFF_FILE);
  await writeFile(target, unifiedDiff(files), "utf8");
  return fileInfo(target);
}

async function hasTypesCondition(patched: AcquiredPackage): Promise<boolean> {
  try {
    const pkg = JSON.parse(await readFile(path.join(patched.packageDir, "package.json"), "utf8")) as { exports?: { "."?: unknown } };
    const root = pkg.exports?.["."];
    return typeof root === "object" && root !== null && "types" in root;
  } catch {
    return false;
  }
}

const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export interface DeliverableOutcome {
  deliverable: Deliverable;
  warnings: string[];
}

async function attempt(label: string, body: () => Promise<DeliverableFile>, warnings: string[]): Promise<DeliverableFile | null> {
  try {
    return await body();
  } catch (e) {
    warnings.push(`${label} failed: ${errorText(e)}`);
    return null;
  }
}

export async function buildDeliverable(
  sandbox: Sandbox,
  original: AcquiredPackage,
  patched: AcquiredPackage,
  jobDir: string,
  treeSummary: PatchSummary,
): Promise<DeliverableOutcome> {
  const warnings: string[] = [];
  const summary = relativeToPackage(treeSummary, original.name);
  const tarball = await attempt("Packing the patched package", () => packPatched(sandbox, patched, jobDir), warnings);
  const diff = await attempt("Writing patch.diff", () => writePatchDiff(original, patched, jobDir, summary), warnings);
  const deliverable: Deliverable = {
    tarball,
    diff,
    summary,
    packageRoot: packageRootLabel(original.name),
    typesCondition: await hasTypesCondition(patched),
  };
  if (warnings.length > 0) deliverable.unavailableReason = warnings.join(" ");
  return { deliverable, warnings };
}
