/**
 * Equivalence report data models. Every type is JSON-native (no undefined, Date, or class instances),
 * so a report survives a JSON round trip unchanged. Values from package code are stored in Wire form.
 */
import type { CallOutcome } from "../sandbox/sandbox.js";
import type { Wire } from "../wire/codec.js";
import { computeVerdict } from "./verdict.js";

export { computeVerdict };

export const DISCLAIMER = "Random testing is evidence of equivalence, not formal proof.";

// Re-exported so callers import the whole report API from one module. The use is at call time only.
export { toMarkdown } from "./markdown.js";

export function toJson(report: EquivalenceReport): string {
  return JSON.stringify(report, null, 2);
}

export function fromJson(text: string): EquivalenceReport {
  const value: unknown = JSON.parse(text);
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Invalid equivalence report: expected a JSON object.");
  }
  const r = value as Partial<EquivalenceReport>;
  if (r.schemaVersion !== 1 || !Array.isArray(r.properties) || typeof r.verdict !== "string") {
    throw new Error("Invalid equivalence report: missing or unsupported fields.");
  }
  return value as EquivalenceReport;
}

/** Maximum number of mismatch or timeout records kept per entry point. Counts stay exact beyond this. */
export const MAX_DETAIL_RECORDS = 20;

export type Verdict = "pass" | "fail" | "inconclusive";

export type StepName = "analyze" | "test" | "patch" | "prove";

export type StopCode =
  | "not-found"
  | "no-testable-exports"
  | "native-addon"
  | "esm-only"
  | "load-failed"
  | "tests-do-not-compile"
  | "already-dual"
  | "missing-exports"
  | "unsupported-format"
  | "prove-failed";

export const STOP_CODES: readonly StopCode[] = [
  "not-found",
  "no-testable-exports",
  "native-addon",
  "esm-only",
  "load-failed",
  "tests-do-not-compile",
  "already-dual",
  "missing-exports",
  "unsupported-format",
  "prove-failed",
];

export const MAX_STOP_DETAIL = 4000;

/** Reports written before stop codes existed have only step and reason. */
export interface StoppedAt {
  step: StepName;
  reason: string;
  code?: StopCode;
  /** Raw error text, stack included, at most MAX_STOP_DETAIL characters. */
  detail?: string;
}

export function boundDetail(text: string, max: number = MAX_STOP_DETAIL): string {
  const chars = Array.from(text);
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join("")}…`;
}

export function stoppedAtOf(step: StepName, reason: string, code?: StopCode, detail?: string): StoppedAt {
  return {
    step,
    reason,
    ...(code === undefined ? {} : { code }),
    ...(detail === undefined || detail === "" ? {} : { detail: boundDetail(detail) }),
  };
}

export type EntryPointName = "cjs" | "esm";

export type CallOutcomeJson = CallOutcome;

export interface MismatchRecord {
  functionName: string;
  caseIndex: number;
  entryPoint: EntryPointName;
  input: Wire[];
  originalResult: CallOutcomeJson;
  patchedResult: CallOutcomeJson;
}

export interface TimeoutRecord {
  functionName: string;
  caseIndex: number;
  entryPoint: EntryPointName;
  reason: "per-call" | "overall";
  side: "original" | "patched";
}

export interface EntryPointResult {
  casesRun: number;
  /** Total count, may exceed mismatchDetails.length. */
  mismatches: number;
  /** Total count, may exceed timeoutDetails.length. */
  timeouts: number;
  result: "pass" | "fail";
  mismatchDetails: MismatchRecord[];
  timeoutDetails: TimeoutRecord[];
}

export interface PropertyResult {
  name: string;
  functionName: string;
  casesRun: number;
  mismatches: number;
  timeouts: number;
  result: "pass" | "fail";
  entryPoints: { cjs: EntryPointResult; esm: EntryPointResult };
}

export interface FlakyExclusion {
  functionName: string;
  reason: string;
}

export interface EquivalenceReport {
  schemaVersion: 1;
  package: { name: string; version: string };
  generatedAt: string;
  seed: number;
  seedSource: "user" | "generated";
  casesPerProperty: number;
  verdict: Verdict;
  stoppedAt: null | StoppedAt;
  /** Exported functions in the BehaviorSpec (M). */
  functionsTotal: number;
  /** Functions actually compared (N), not excluded as flaky. */
  functionsCompared: number;
  properties: PropertyResult[];
  excludedFunctions: FlakyExclusion[];
  /** Non-empty note when excludedFunctions is non-empty, else an empty string. */
  excludedNote: string;
  warnings: string[];
  disclaimer: typeof DISCLAIMER;
  /** Present only when at least one function was called with `new`. Older reports omit it. */
  callStyles?: CallStyles;
}

export interface CallStyles {
  construct: string[];
}

export const NO_COMPARABLE_WARNING = "No comparable functions: every function was excluded.";

export const EXCLUDED_NOTE = "The listed functions were excluded from the equivalence comparison.";

interface BaseInput {
  package: { name: string; version: string };
  generatedAt: string;
  seed: number;
  seedSource: "user" | "generated";
  casesPerProperty: number;
  functionsTotal: number;
  warnings?: string[];
}

export interface ReportInput extends BaseInput {
  functionsCompared: number;
  properties: PropertyResult[];
  excludedFunctions: FlakyExclusion[];
  calledWithNew?: string[];
}

export interface StoppedInput extends BaseInput {
  step: StepName;
  reason: string;
  code?: StopCode;
  detail?: string;
}

function callStylesField(construct: string[] | undefined): { callStyles?: CallStyles } {
  return construct === undefined || construct.length === 0 ? {} : { callStyles: { construct: [...construct] } };
}

export function buildReport(input: ReportInput): EquivalenceReport {
  const warnings = [...(input.warnings ?? [])];
  if (input.functionsCompared === 0 && !warnings.includes(NO_COMPARABLE_WARNING)) {
    warnings.push(NO_COMPARABLE_WARNING);
  }
  const base: Omit<EquivalenceReport, "verdict"> = {
    schemaVersion: 1 as const,
    package: input.package,
    generatedAt: input.generatedAt,
    seed: input.seed,
    seedSource: input.seedSource,
    casesPerProperty: input.casesPerProperty,
    stoppedAt: null,
    functionsTotal: input.functionsTotal,
    functionsCompared: input.functionsCompared,
    properties: input.properties,
    excludedFunctions: input.excludedFunctions,
    excludedNote: input.excludedFunctions.length > 0 ? EXCLUDED_NOTE : "",
    warnings,
    disclaimer: DISCLAIMER,
    ...callStylesField(input.calledWithNew),
  };
  return { ...base, verdict: computeVerdict(base) };
}

export function buildStoppedReport(input: StoppedInput): EquivalenceReport {
  return {
    schemaVersion: 1,
    package: input.package,
    generatedAt: input.generatedAt,
    seed: input.seed,
    seedSource: input.seedSource,
    casesPerProperty: input.casesPerProperty,
    verdict: "fail",
    stoppedAt: stoppedAtOf(input.step, input.reason, input.code, input.detail),
    functionsTotal: input.functionsTotal,
    functionsCompared: 0,
    properties: [],
    excludedFunctions: [],
    excludedNote: "",
    warnings: [...(input.warnings ?? [])],
    disclaimer: DISCLAIMER,
  };
}
