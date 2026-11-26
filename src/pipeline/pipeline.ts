/**
 * Resurrection pipeline: sequences Analyze, Test, Patch, Prove and turns every stop path into one stopped report.
 * Package code only ever runs through the injected Sandbox.
 */
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { createAnalyzer, NoTestableExportsError, PackageNotFoundError, type Analyzer } from "../analyzer/analyzer.js";
import type { BehaviorSpec } from "../analyzer/behavior-spec.js";
import {
  createPackageSource,
  NpmPackageNotFoundError,
  packageDirFor,
  parsePackageSpec,
  type AcquiredPackage,
  type PackageSource,
} from "../package/package-source.js";
import { createPatcher, type Patcher, type PatchResult } from "../patcher/patcher.js";
import { selectSeed } from "../prover/compare.js";
import { DEFAULT_RUNS, createProver, type Prover } from "../prover/prover.js";
import {
  buildReport,
  buildStoppedReport,
  toJson,
  toMarkdown,
  type EquivalenceReport,
  type StepName,
} from "../report/report.js";
import { createSandbox, type Sandbox } from "../sandbox/sandbox.js";
import { FileTestGenerator, type TestGenerator } from "../testgen/test-generator.js";
import type { JobEvent, ResurrectOptions, ResurrectResult, StepStatus } from "./events.js";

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

/** Thrown internally to end the job with a stopped report. */
class StopJob extends Error {
  constructor(
    public readonly step: StepName,
    public readonly reason: string,
  ) {
    super(reason);
  }
}

const errorMessage = (e: unknown): string => (e instanceof Error ? e.message : String(e));

const dirLabel = (name: string, version: string): string => `${name.replace(/[\\/]/g, "__")}-${version}`;

interface Run {
  options: ResurrectOptions;
  deps: PipelineDeps;
  emit: (e: JobEvent) => void;
}

function stepEvent(run: Run, step: StepName, status: StepStatus, reason?: string): void {
  const e: JobEvent = { type: "step", step, status, at: run.deps.now().toISOString() };
  if (reason !== undefined) e.reason = reason;
  run.emit(e);
}

/** Runs one step: emits running, then succeeded, or failed when the step stops the job. */
async function runStep<T>(run: Run, step: StepName, body: () => Promise<T>): Promise<T> {
  stepEvent(run, step, "running");
  try {
    const value = await body();
    stepEvent(run, step, "succeeded");
    return value;
  } catch (e) {
    if (e instanceof StopJob) stepEvent(run, step, "failed", e.reason);
    throw e;
  }
}

/** Moves the staging directory to its final job directory, replacing any previous job. */
async function placeJobDir(staging: string, finalDir: string): Promise<void> {
  await rm(finalDir, { recursive: true, force: true });
  await rename(staging, finalDir);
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
      throw new StopJob("analyze", e.message);
    }
    throw e;
  }
  const jobDir = path.resolve(options.outDir, dirLabel(acquired.name, acquired.version));
  await placeJobDir(staging, jobDir);
  const installRoot = path.join(jobDir, "original");
  const original = { ...acquired, installRoot, packageDir: packageDirFor(installRoot, acquired.name) };
  return { original, jobDir };
}

function patchStopReason(result: Exclude<PatchResult, { status: "patched" }>): string {
  if (result.status === "no-patch") {
    return "The package already ships both import and require entry points; there is nothing to patch (already dual).";
  }
  if (result.reason === "missing-exports") {
    return `The ESM entry point is missing exports: ${result.missingNames.join(", ")}`;
  }
  return `Unsupported package format: ${result.detail}`;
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
  });
}

async function analyzeStep(run: Run, ctx: Context, original: AcquiredPackage, jobDir: string): Promise<BehaviorSpec> {
  try {
    return await run.deps.analyzer.analyze(original, jobDir, run.deps.sandbox);
  } catch (e) {
    if (e instanceof PackageNotFoundError || e instanceof NoTestableExportsError) {
      throw new StopJob("analyze", e.message);
    }
    throw e;
  }
}

async function testStep(run: Run, ctx: Context, spec: BehaviorSpec, jobDir: string): Promise<void> {
  const artifacts = await run.deps.testGenerator.generate(spec, jobDir, { seed: ctx.seed, numRuns: ctx.runs });
  if (artifacts.compileDiagnostics.length > 0) {
    const d = artifacts.compileDiagnostics[0];
    const more = artifacts.compileDiagnostics.length - 1;
    const suffix = more > 0 ? ` (and ${more} more)` : "";
    throw new StopJob("test", `Generated tests do not compile: ${d.file}:${d.line}: ${d.message}${suffix}`);
  }
}

async function patchStep(run: Run, original: AcquiredPackage, jobDir: string): Promise<AcquiredPackage> {
  const result = await run.deps.patcher.patch(original, jobDir, run.deps.sandbox);
  if (result.status !== "patched") throw new StopJob("patch", patchStopReason(result));
  return result.patched;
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
    throw new StopJob("prove", `Internal failure while proving equivalence: ${errorMessage(e)}`);
  }
  const functionsTotal = spec.functions.length;
  return buildReport({
    package: ctx.pkg,
    generatedAt: deps.now().toISOString(),
    seed: ctx.seed,
    seedSource: ctx.seedSource,
    casesPerProperty: ctx.runs,
    functionsTotal,
    functionsCompared: Math.max(0, functionsTotal - result.excludedFunctions.length),
    properties: result.properties,
    excludedFunctions: result.excludedFunctions,
  });
}

/** Runs the four steps. Stops become a stopped report; unexpected errors are rethrown after an `error` event. */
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
    const patched = await runStep(run, "patch", () => patchStep(run, acquired, jobDir));
    report = await runStep(run, "prove", () => proveStep(run, ctx, behaviorSpec, acquired, patched));
  } catch (e) {
    if (!(e instanceof StopJob)) throw e;
    report = stoppedReport(run, ctx, e);
  }
  const reportPaths = await writeReport(jobDir, report);
  run.emit({ type: "done", verdict: report.verdict, reportPaths });
  return { report, jobDir };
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
    emit({ type: "error", message: errorMessage(e) });
    throw e;
  }
}
