/**
 * Resurrection pipeline: sequences Analyze, Test, Patch, Prove and turns every stop path into one stopped report.
 * Package code only ever runs through the injected Sandbox.
 */
import { cp, mkdir, rename as fsRename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  AnalyzeFailedError,
  createAnalyzer,
  NoTestableExportsError,
  PackageNotFoundError,
  type Analyzer,
} from "../analyzer/analyzer.js";
import type { BehaviorSpec } from "../analyzer/behavior-spec.js";
import {
  createPackageSource,
  NpmPackageNotFoundError,
  packageDirFor,
  parsePackageSpec,
  type AcquiredPackage,
  type PackageSource,
} from "../package/package-source.js";
import { buildDeliverable, type Deliverable } from "../patcher/deliverable.js";
import { createPatcher, type Patcher, type PatchResult } from "../patcher/patcher.js";
import { selectSeed } from "../prover/compare.js";
import { DEFAULT_RUNS, constructorsCalledWithNew, createProver, type Prover } from "../prover/prover.js";
import {
  buildReport,
  buildStoppedReport,
  toJson,
  toMarkdown,
  boundDetail,
  stoppedAtOf,
  type EquivalenceReport,
  type StepName,
  type StopCode,
} from "../report/report.js";
import { createSandbox, type Sandbox } from "../sandbox/sandbox.js";
import { FileTestGenerator, type TestGenerator } from "../testgen/test-generator.js";
import type { JobEvent, LogLevel, ResurrectOptions, ResurrectResult, StepStatus } from "./events.js";
import {
  acquiredMessage,
  compileMessage,
  determinismMessage,
  excludedMessage,
  exportsMessage,
  oneLine,
  packedMessage,
  patchMessage,
  patchSkippedMessage,
  propertyMessage,
  stopMessage,
  testsMessage,
  verdictMessage,
} from "./log-messages.js";

export type { JobEvent, ResurrectOptions, ResurrectResult, StepName, StepStatus };
// Re-exported so front ends validate package specs without importing the package step module.
export { parsePackageSpec, UnsupportedSourceError } from "../package/package-source.js";

export interface PipelineDeps {
  sandbox: Sandbox;
  packages: PackageSource;
  analyzer: Analyzer;
  testGenerator: TestGenerator;
  patcher: Patcher;
  prover: Prover;
  random: () => number;
  now: () => Date;
}

export function defaultDeps(): PipelineDeps {
  const sandbox = createSandbox();
  return {
    sandbox,
    packages: createPackageSource(sandbox),
    analyzer: createAnalyzer(),
    testGenerator: new FileTestGenerator(),
    patcher: createPatcher(),
    prover: createProver(),
    random: Math.random,
    now: () => new Date(),
  };
}

export const REPORT_JSON = "equivalence-report.json";
export const REPORT_MD = "equivalence-report.md";

export class StopJob extends Error {
  constructor(
    public readonly step: StepName,
    public readonly reason: string,
    public readonly code?: StopCode,
    public readonly detail?: string,
  ) {
    super(reason);
  }
}

const errorMessage = (e: unknown): string => (e instanceof Error ? e.message : String(e));

const errorDetail = (e: unknown): string => boundDetail(e instanceof Error && typeof e.stack === "string" ? e.stack : String(e));

const dirLabel = (name: string, version: string): string => `${name.replace(/[\\/]/g, "__")}-${version}`;

interface Run {
  options: ResurrectOptions;
  deps: PipelineDeps;
  emit: (e: JobEvent) => void;
}

function stepEvent(run: Run, step: StepName, status: StepStatus, stop?: StopJob): void {
  const at = run.deps.now().toISOString();
  if (stop === undefined) return run.emit({ type: "step", step, status, at });
  const { reason, code, detail } = stoppedAtOf(step, stop.reason, stop.code, stop.detail);
  run.emit({ type: "step", step, status, reason, ...(code === undefined ? {} : { code }), ...(detail === undefined ? {} : { detail }), at });
}

function logEvent(run: Run, step: StepName, level: LogLevel, message: string): void {
  run.emit({ type: "log", step, level, message, at: run.deps.now().toISOString() });
}

async function runStep<T>(run: Run, step: StepName, body: () => Promise<T>): Promise<T> {
  stepEvent(run, step, "running");
  try {
    const value = await body();
    stepEvent(run, step, "succeeded");
    return value;
  } catch (e) {
    if (e instanceof StopJob) {
      logEvent(run, step, "error", stopMessage(e.step, e.reason));
      stepEvent(run, step, "failed", e);
    }
    throw e;
  }
}

const RETRYABLE_CODES = new Set(["EPERM", "EBUSY", "EACCES"]);
const RENAME_BACKOFF_MS = [50, 100, 200, 400, 800];

type Rename = (from: string, to: string) => Promise<void>;

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const isRetryable = (e: unknown): boolean => RETRYABLE_CODES.has((e as NodeJS.ErrnoException).code ?? "");

// Windows reports EPERM/EBUSY/EACCES while antivirus or indexers briefly hold a freshly written folder.
export async function renameWithRetry(
  from: string,
  to: string,
  rename: Rename = fsRename,
  backoffMs: number[] = RENAME_BACKOFF_MS,
): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await rename(from, to);
    } catch (e) {
      const delay = backoffMs[attempt];
      if (delay === undefined || !isRetryable(e)) throw e;
      await pause(delay);
    }
  }
}

// A handle held by a watcher or scanner can block renaming a folder tree for good, while copying it still works.
async function moveDir(from: string, to: string, rename: Rename, backoffMs: number[]): Promise<void> {
  try {
    return await renameWithRetry(from, to, rename, backoffMs);
  } catch (e) {
    if (!isRetryable(e)) throw e;
  }
  try {
    await cp(from, to, { recursive: true, errorOnExist: true, force: false, verbatimSymlinks: true });
  } catch (e) {
    await rm(to, { recursive: true, force: true }).catch(() => undefined);
    throw e;
  }
  await rm(from, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }).catch(() => undefined);
}
const exists = (target: string): Promise<boolean> =>
  stat(target).then(
    () => true,
    () => false,
  );

// The old folder is moved aside first so a failed placement never destroys earlier output.
export async function placeJobDir(
  staging: string,
  finalDir: string,
  rename: Rename = fsRename,
  backoffMs: number[] = RENAME_BACKOFF_MS,
): Promise<void> {
  const move = (from: string, to: string): Promise<void> => moveDir(from, to, rename, backoffMs);
  const aside = `${finalDir}.old-${process.pid}-${Date.now().toString(36)}`;
  const hadOld = await exists(finalDir);
  if (hadOld) await move(finalDir, aside);
  try {
    await move(staging, finalDir);
  } catch (e) {
    if (hadOld) await move(aside, finalDir).catch(() => undefined);
    throw e;
  }
  if (hadOld) await rm(aside, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }).catch(() => undefined);
}

async function acquireOriginal(
  run: Run,
  spec: { name: string; version?: string },
): Promise<{ original: AcquiredPackage; jobDir: string }> {
  const { options, deps } = run;
  const staging = path.resolve(options.outDir, `.staging-${Math.floor(deps.random() * 2 ** 32).toString(16)}`);
  let acquired: AcquiredPackage;
  try {
    acquired = await deps.packages.acquire(spec, path.join(staging, "original"));
  } catch (e) {
    await rm(staging, { recursive: true, force: true });
    if (e instanceof NpmPackageNotFoundError || e instanceof PackageNotFoundError) {
      throw new StopJob("analyze", e.message, "not-found");
    }
    throw e;
  }
  logEvent(run, "analyze", "info", acquiredMessage(acquired.name, acquired.version));
  const jobDir = path.resolve(options.outDir, dirLabel(acquired.name, acquired.version));
  await placeJobDir(staging, jobDir);
  const installRoot = path.join(jobDir, "original");
  const original = { ...acquired, installRoot, packageDir: packageDirFor(installRoot, acquired.name) };
  return { original, jobDir };
}

export function patchStopReason(result: Exclude<PatchResult, { status: "patched" }>): string {
  if (result.status === "no-patch") {
    return "The package already ships both import and require entry points; there is nothing to patch (already dual).";
  }
  if (result.reason === "missing-exports") {
    return `The ESM entry point is missing exports: ${result.missingNames.join(", ")}`;
  }
  return `Unsupported package format: ${result.detail}`;
}

export function patchStopCode(result: Exclude<PatchResult, { status: "patched" }>): StopCode {
  if (result.status === "no-patch") return "already-dual";
  if (result.reason === "missing-exports") return "missing-exports";
  return result.format === "esm-only" ? "esm-only" : "unsupported-format";
}

async function writeReport(jobDir: string, report: EquivalenceReport): Promise<{ json: string; markdown: string }> {
  await mkdir(jobDir, { recursive: true });
  const paths = { json: path.join(jobDir, REPORT_JSON), markdown: path.join(jobDir, REPORT_MD) };
  await writeFile(paths.json, toJson(report) + "\n", "utf8");
  await writeFile(paths.markdown, toMarkdown(report), "utf8");
  return paths;
}

interface Context {
  seed: number;
  seedSource: "user" | "generated";
  runs: number;
  pkg: { name: string; version: string };
  spec?: BehaviorSpec;
}

function stoppedReport(run: Run, ctx: Context, stop: StopJob): EquivalenceReport {
  return buildStoppedReport({
    package: ctx.pkg,
    generatedAt: run.deps.now().toISOString(),
    seed: ctx.seed,
    seedSource: ctx.seedSource,
    casesPerProperty: ctx.runs,
    functionsTotal: ctx.spec?.functions.length ?? 0,
    step: stop.step,
    reason: stop.reason,
    ...(stop.code === undefined ? {} : { code: stop.code }),
    ...(stop.detail === undefined ? {} : { detail: stop.detail }),
  });
}

export function analyzeStopFor(e: unknown): StopJob | undefined {
  if (e instanceof PackageNotFoundError) return new StopJob("analyze", e.message, "not-found");
  if (e instanceof NoTestableExportsError) return new StopJob("analyze", e.message, "no-testable-exports");
  if (e instanceof AnalyzeFailedError) return new StopJob("analyze", e.reason, e.kind, e.detail);
  return undefined;
}

async function analyzeStep(run: Run, ctx: Context, original: AcquiredPackage, jobDir: string): Promise<BehaviorSpec> {
  try {
    const spec = await run.deps.analyzer.analyze(original, jobDir, run.deps.sandbox);
    logEvent(run, "analyze", "info", exportsMessage(spec.functions.map((f) => f.name), spec.moduleFormat));
    return spec;
  } catch (e) {
    throw analyzeStopFor(e) ?? e;
  }
}

async function testStep(run: Run, ctx: Context, spec: BehaviorSpec, jobDir: string): Promise<void> {
  const artifacts = await run.deps.testGenerator.generate(spec, jobDir, { seed: ctx.seed, numRuns: ctx.runs });
  logEvent(
    run,
    "test",
    "info",
    testsMessage(artifacts.propertyFiles.length, artifacts.generators.length, ctx.seed, ctx.runs),
  );
  if (artifacts.compileDiagnostics.length > 0) {
    const d = artifacts.compileDiagnostics[0];
    logEvent(run, "test", "error", compileMessage(`${d.file}:${d.line}: ${d.message}`, artifacts.compileDiagnostics.length));
    const more = artifacts.compileDiagnostics.length - 1;
    const suffix = more > 0 ? ` (and ${more} more)` : "";
    const reason = `Generated tests do not compile: ${d.file}:${d.line}: ${d.message}${suffix}`;
    throw new StopJob("test", reason, "tests-do-not-compile");
  }
}

interface PatchOutcome {
  patched: AcquiredPackage;
  deliverable: Deliverable;
}

async function patchStep(run: Run, original: AcquiredPackage, jobDir: string): Promise<PatchOutcome> {
  const result = await run.deps.patcher.patch(original, jobDir, run.deps.sandbox);
  if (result.status !== "patched") {
    const reason = patchStopReason(result);
    logEvent(run, "patch", "warn", patchSkippedMessage(reason));
    throw new StopJob("patch", reason, patchStopCode(result));
  }
  const { added, modified, removed } = result.summary;
  logEvent(run, "patch", "info", patchMessage(added.length, modified.length, removed.length));
  const { deliverable, warnings } = await buildDeliverable(run.deps.sandbox, original, result.patched, jobDir, result.summary);
  for (const warning of warnings) logEvent(run, "patch", "warn", oneLine(warning));
  if (deliverable.tarball !== null) logEvent(run, "patch", "info", packedMessage(deliverable.tarball.file, deliverable.tarball.bytes));
  return { patched: result.patched, deliverable };
}

async function proveStep(
  run: Run,
  ctx: Context,
  spec: BehaviorSpec,
  original: AcquiredPackage,
  patched: AcquiredPackage,
): Promise<EquivalenceReport> {
  const { options, deps } = run;
  let result;
  try {
    result = await deps.prover.prove(
      { spec, original, patched, options: { seed: ctx.seed, runs: ctx.runs, limits: options.limits } },
      deps.sandbox,
    );
  } catch (e) {
    throw new StopJob("prove", `Internal failure while proving equivalence: ${errorMessage(e)}`, "prove-failed", errorDetail(e));
  }
  const functionsTotal = spec.functions.length;
  for (const x of result.excludedFunctions) {
    logEvent(run, "prove", "warn", excludedMessage(x.functionName, x.reason));
  }
  logEvent(run, "prove", "info", determinismMessage(functionsTotal, result.excludedFunctions.length));
  for (const property of result.properties) {
    const { level, message } = propertyMessage(property);
    logEvent(run, "prove", level, message);
  }
  const report = buildReport({
    package: ctx.pkg,
    generatedAt: deps.now().toISOString(),
    seed: ctx.seed,
    seedSource: ctx.seedSource,
    casesPerProperty: ctx.runs,
    functionsTotal,
    functionsCompared: Math.max(0, functionsTotal - result.excludedFunctions.length),
    properties: result.properties,
    excludedFunctions: result.excludedFunctions,
    calledWithNew: constructorsCalledWithNew(spec),
  });
  const verdict = verdictMessage(report.verdict, report.functionsCompared, report.functionsTotal);
  logEvent(run, "prove", verdict.level, verdict.message);
  return report;
}

async function execute(run: Run): Promise<ResurrectResult> {
  const { options, deps } = run;
  const spec = parsePackageSpec(options.packageSpec);
  const { seed, source } = selectSeed(options.seed, deps.random);
  const ctx: Context = {
    seed,
    seedSource: source,
    runs: options.runs ?? DEFAULT_RUNS,
    pkg: { name: spec.name, version: spec.version ?? "unknown" },
  };
  let jobDir = path.resolve(options.outDir, dirLabel(spec.name, spec.version ?? "unknown"));
  let report: EquivalenceReport;
  let deliverable: Deliverable | null = null;
  try {
    const acquired = await runStep(run, "analyze", async () => {
      const a = await acquireOriginal(run, spec);
      jobDir = a.jobDir;
      ctx.pkg = { name: a.original.name, version: a.original.version };
      ctx.spec = await analyzeStep(run, ctx, a.original, a.jobDir);
      return a.original;
    });
    const behaviorSpec = ctx.spec as BehaviorSpec;
    await runStep(run, "test", () => testStep(run, ctx, behaviorSpec, jobDir));
    const patch = await runStep(run, "patch", () => patchStep(run, acquired, jobDir));
    deliverable = patch.deliverable;
    report = await runStep(run, "prove", () => proveStep(run, ctx, behaviorSpec, acquired, patch.patched));
  } catch (e) {
    if (!(e instanceof StopJob)) throw e;
    report = stoppedReport(run, ctx, e);
  }
  const reportPaths = await writeReport(jobDir, report);
  run.emit({ type: "done", verdict: report.verdict, reportPaths });
  return { report, jobDir, deliverable };
}

export async function runResurrection(
  options: ResurrectOptions,
  deps: PipelineDeps = defaultDeps(),
): Promise<ResurrectResult> {
  // A throwing listener must not break the job.
  const emit = (e: JobEvent): void => {
    try {
      options.onEvent?.(e);
    } catch {
      /* best effort */
    }
  };
  try {
    return await execute({ options, deps, emit });
  } catch (e) {
    emit({ type: "error", message: errorMessage(e), detail: errorDetail(e) });
    throw e;
  }
}
