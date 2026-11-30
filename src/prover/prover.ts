/**
 * Prover: runs identical seeded inputs through the original and patched packages (always via the Sandbox)
 * and records matches, mismatches and timeout cases. Random testing is evidence, not formal proof.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { callStyleOf, type BehaviorSpec, type ExportedFunctionSpec } from "../analyzer/behavior-spec.js";
import { resolveCjsEntryPath } from "../analyzer/analyzer.js";
import type { AcquiredPackage } from "../package/package-source.js";
import {
  MAX_DETAIL_RECORDS,
  type CallOutcomeJson,
  type EntryPointName,
  type EntryPointResult,
  type FlakyExclusion,
  type MismatchRecord,
  type PropertyResult,
  type TimeoutRecord,
} from "../report/report.js";
import type { CallOutcome, ModuleTarget, Sandbox, SandboxLimits } from "../sandbox/sandbox.js";
import { sampleInputs } from "../testgen/arbitraries.js";
import { encode, type Wire } from "../wire/codec.js";
import { compareOutcomes } from "./compare.js";

export const DEFAULT_RUNS = 100;

export interface ProveOptions {
  seed: number;
  runs?: number;
  limits?: Partial<SandboxLimits>;
}

export type ProveProgress =
  | { type: "function-start"; functionName: string; index: number; total: number }
  | { type: "function-excluded"; functionName: string; index: number; total: number; reason: string }
  | { type: "function-done"; functionName: string; index: number; total: number; result: "pass" | "fail" };

export interface ProveResult {
  properties: PropertyResult[];
  excludedFunctions: FlakyExclusion[];
}

export interface ProveInput {
  spec: BehaviorSpec;
  original: AcquiredPackage;
  patched: AcquiredPackage;
  options: ProveOptions;
}

export interface Prover {
  prove(input: ProveInput, sandbox: Sandbox, onProgress?: (e: ProveProgress) => void): Promise<ProveResult>;
}

type Classified =
  | { kind: "match" }
  | { kind: "mismatch" }
  | { kind: "timeout"; reason: "per-call" | "overall"; side: "original" | "patched" };

/** Classifies one case. A timeout on either side is a Timeout_Case and never also a mismatch. */
export function classifyCase(original: CallOutcome, patched: CallOutcome): Classified {
  if (original.kind === "timeout") return { kind: "timeout", reason: original.reason, side: "original" };
  if (patched.kind === "timeout") return { kind: "timeout", reason: patched.reason, side: "patched" };
  return compareOutcomes(original, patched).equal ? { kind: "match" } : { kind: "mismatch" };
}

export function firstDifferingCase(a: CallOutcome[], b: CallOutcome[]): number {
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) {
    if (a[i] === undefined || b[i] === undefined || !compareOutcomes(a[i], b[i]).equal) return i;
  }
  return -1;
}

export function flakyReason(index: number): string {
  return `Original_Version results differed between run A and run B at case index ${index}`;
}

interface EntryInput {
  functionName: string;
  entryPoint: EntryPointName;
  inputs: Wire[][];
  original: CallOutcome[];
  patched: CallOutcome[];
}

export function scoreEntryPoint(e: EntryInput): EntryPointResult {
  const mismatchDetails: MismatchRecord[] = [];
  const timeoutDetails: TimeoutRecord[] = [];
  let mismatches = 0;
  let timeouts = 0;
  for (let i = 0; i < e.inputs.length; i++) {
    const o = e.original[i];
    const p = e.patched[i];
    const c = classifyCase(o, p);
    if (c.kind === "mismatch") {
      mismatches++;
      if (mismatchDetails.length < MAX_DETAIL_RECORDS) {
        mismatchDetails.push({
          functionName: e.functionName,
          caseIndex: i,
          entryPoint: e.entryPoint,
          input: e.inputs[i],
          originalResult: o as CallOutcomeJson,
          patchedResult: p as CallOutcomeJson,
        });
      }
    } else if (c.kind === "timeout") {
      timeouts++;
      if (timeoutDetails.length < MAX_DETAIL_RECORDS) {
        timeoutDetails.push({
          functionName: e.functionName,
          caseIndex: i,
          entryPoint: e.entryPoint,
          reason: c.reason,
          side: c.side,
        });
      }
    }
  }
  return {
    casesRun: e.inputs.length,
    mismatches,
    timeouts,
    result: mismatches === 0 && timeouts === 0 ? "pass" : "fail",
    mismatchDetails,
    timeoutDetails,
  };
}

function conditionPath(exportsField: unknown, condition: "import" | "require"): string | undefined {
  if (typeof exportsField !== "object" || exportsField === null) return undefined;
  const root = (exportsField as Record<string, unknown>)["."];
  if (typeof root !== "object" || root === null) return undefined;
  const target = (root as Record<string, unknown>)[condition];
  return typeof target === "string" ? target : undefined;
}

interface Targets {
  original: ModuleTarget;
  patchedCjs: ModuleTarget;
  patchedEsm: ModuleTarget;
}

async function readPackageJson(dir: string): Promise<{ type?: unknown; main?: unknown; exports?: unknown }> {
  return JSON.parse(await readFile(path.join(dir, "package.json"), "utf8")) as {
    type?: unknown;
    main?: unknown;
    exports?: unknown;
  };
}

async function resolveTargets(original: AcquiredPackage, patched: AcquiredPackage): Promise<Targets> {
  const origJson = await readPackageJson(original.packageDir);
  const patchedJson = await readPackageJson(patched.packageDir);
  const originalEntry = await resolveCjsEntryPath(original.packageDir, origJson);
  if (originalEntry === undefined) throw new Error("The original package has no CommonJS entry point");
  const req = conditionPath(patchedJson.exports, "require");
  const imp = conditionPath(patchedJson.exports, "import");
  if (req === undefined || imp === undefined) {
    throw new Error('Patched package.json must define exports["."].require and exports["."].import');
  }
  return {
    original: { kind: "cjs", entryPath: originalEntry },
    patchedCjs: { kind: "cjs", entryPath: path.resolve(patched.packageDir, req) },
    patchedEsm: { kind: "esm", entryPath: path.resolve(patched.packageDir, imp) },
  };
}

function propertyResult(fn: string, cjs: EntryPointResult, esm: EntryPointResult): PropertyResult {
  const mismatches = cjs.mismatches + esm.mismatches;
  const timeouts = cjs.timeouts + esm.timeouts;
  return {
    name: `${fn}: patched results equal original results`,
    functionName: fn,
    casesRun: cjs.casesRun,
    mismatches,
    timeouts,
    result: cjs.result === "pass" && esm.result === "pass" ? "pass" : "fail",
    entryPoints: { cjs, esm },
  };
}

async function proveFunction(
  fn: ExportedFunctionSpec,
  input: ProveInput,
  targets: Targets,
  sandbox: Sandbox,
): Promise<{ excluded: FlakyExclusion } | { property: PropertyResult }> {
  const { seed, runs = DEFAULT_RUNS, limits } = input.options;
  const inputs = sampleInputs(fn, seed, runs).map((args) => args.map((a) => encode(a)));
  const style = callStyleOf(fn);
  const a = (await sandbox.runCalls(targets.original, fn.name, inputs, limits, style)).outcomes;
  const b = (await sandbox.runCalls(targets.original, fn.name, inputs, limits, style)).outcomes;
  const diff = firstDifferingCase(a, b);
  if (diff >= 0) return { excluded: { functionName: fn.name, reason: flakyReason(diff) } };
  const cjsRun = await sandbox.runCalls(targets.patchedCjs, fn.name, inputs, limits, style);
  const esmRun = await sandbox.runCalls(targets.patchedEsm, fn.name, inputs, limits, style);
  const base = { functionName: fn.name, inputs, original: a };
  const cjs = scoreEntryPoint({ ...base, entryPoint: "cjs", patched: cjsRun.outcomes });
  const esm = scoreEntryPoint({ ...base, entryPoint: "esm", patched: esmRun.outcomes });
  return { property: propertyResult(fn.name, cjs, esm) };
}

export function constructorsCalledWithNew(spec: BehaviorSpec): string[] {
  return spec.functions.filter((fn) => callStyleOf(fn) === "construct").map((fn) => fn.name);
}

export function createProver(): Prover {
  return {
    async prove(input, sandbox, onProgress) {
      const targets = await resolveTargets(input.original, input.patched);
      const properties: PropertyResult[] = [];
      const excludedFunctions: FlakyExclusion[] = [];
      const total = input.spec.functions.length;
      for (const [index, fn] of input.spec.functions.entries()) {
        const functionName = fn.name;
        onProgress?.({ type: "function-start", functionName, index, total });
        const r = await proveFunction(fn, input, targets, sandbox);
        if ("excluded" in r) {
          excludedFunctions.push(r.excluded);
          onProgress?.({ type: "function-excluded", functionName, index, total, reason: r.excluded.reason });
        } else {
          properties.push(r.property);
          onProgress?.({ type: "function-done", functionName, index, total, result: r.property.result });
        }
      }
      return { properties, excludedFunctions };
    },
  };
}

export const prover: Prover = createProver();
