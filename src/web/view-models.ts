/** Pure Dashboard view models. No DOM or server imports, so they run in the browser and in tests. */
import type { JobEvent, LogLevel, StepStatus } from "../pipeline/events.js";
import type {
  EquivalenceReport,
  MismatchRecord,
  PropertyResult,
  StepName,
  StoppedAt,
  StopCode,
  TimeoutRecord,
  Verdict,
} from "../report/report.js";
import type { CallOutcome } from "../sandbox/sandbox.js";
import type { JobSnapshot, JobSummary, ReportTotals } from "../server/api-types.js";
import type { ScanEntry, ScanResult } from "../scanner/scanner.js";
import type { Wire } from "../wire/codec.js";

export const STEP_ORDER: readonly StepName[] = ["analyze", "test", "patch", "prove"];

export interface TombstoneView {
  name: string;
  version: string;
  lastPublish: string;
  reasons: string[];
}

export interface StepState {
  status: StepStatus;
  reason?: string;
  code?: StopCode;
  detail?: string;
}

export interface ProgressState {
  steps: Record<StepName, StepState>;
  verdict?: Verdict;
  error?: string;
  errorDetail?: string;
}

/** A failed step's state with only the fields that are present, so it stays JSON-native. */
export function failedStep(stop: { reason?: string; code?: StopCode; detail?: string }): StepState {
  return {
    status: "failed",
    ...(stop.reason === undefined ? {} : { reason: stop.reason }),
    ...(stop.code === undefined ? {} : { code: stop.code }),
    ...(stop.detail === undefined ? {} : { detail: stop.detail }),
  };
}

export interface ReportRow {
  property: string;
  cases: number;
  mismatches: number;
  timeouts: number;
  cjs: "pass" | "fail";
  esm: "pass" | "fail";
}

/** The verdict as the Dashboard shows it. The report keeps `fail` for a stop that needs no patch. */
export type DisplayVerdict = Verdict | "no-patch";

export interface ReportView {
  verdictText: "PASS" | "FAIL" | "INCONCLUSIVE" | "NO PATCH NEEDED";
  verdictClass: "verdict-pass" | "verdict-fail" | "verdict-inconclusive" | "verdict-no-patch";
  coverage: string;
  rows: ReportRow[];
  excluded: { functionName: string; reason: string }[];
  disclaimer: string;
  downloads: { json: string; markdown: string };
  details: PropertyDetailView[];
  stopNotice: StopNotice | null;
}

const VERDICT_TEXT = { pass: "PASS", fail: "FAIL", inconclusive: "INCONCLUSIVE", "no-patch": "NO PATCH NEEDED" } as const;
export const NO_PATCH_RESULT_NOTE = "The JSON report records the verdict as fail, because a stopped run compares nothing.";
export const RESULT_LABEL = { pass: "Pass", fail: "Fail" } as const;
export const STATUS_LABEL: Readonly<Record<StepStatus, string>> = {
  pending: "Pending",
  running: "Running",
  succeeded: "Succeeded",
  failed: "Failed",
};
const VERDICT_CLASS = {
  pass: "verdict-pass",
  fail: "verdict-fail",
  inconclusive: "verdict-inconclusive",
  "no-patch": "verdict-no-patch",
} as const;

/** A stop because the package already has what the patch would add: both entry points, or ESM only. */
export function needsNoPatch(stop: Pick<StoppedAt, "step" | "reason" | "code"> | null | undefined): boolean {
  if (stop === null || stop === undefined) return false;
  return stopKind(stop) === "no-patch-applied" || isEsmOnlyStop(stop);
}

export function displayVerdict(report: Pick<EquivalenceReport, "verdict" | "stoppedAt">): DisplayVerdict {
  return needsNoPatch(report.stoppedAt) ? "no-patch" : report.verdict;
}

/** A failed step whose stop only means the package needs no patch. */
export function isNoPatchStep(step: StepName, state: StepState): boolean {
  if (state.status !== "failed") return false;
  return needsNoPatch({ step, reason: state.reason ?? "", ...(state.code === undefined ? {} : { code: state.code }) });
}

export function noPatchStep(progress: ProgressState): StepName | null {
  if (progress.error !== undefined) return null;
  return STEP_ORDER.find((step) => isNoPatchStep(step, progress.steps[step])) ?? null;
}

export const NO_PATCH_LABEL = "No patch needed";

export function noPatchSentence(step: StepName, state: StepState): string {
  const stop = { step, reason: state.reason ?? "", ...(state.code === undefined ? {} : { code: state.code }) };
  if (isEsmOnlyStop(stop)) return `${NO_PATCH_LABEL}: the package is already ESM-only; Reanimator only patches CommonJS-only packages.`;
  return `${NO_PATCH_LABEL}: the package already provides both CommonJS and ESM entry points.`;
}

function isFlagged(entry: ScanEntry): boolean {
  return entry.status === "deprecated" || entry.status === "stale";
}

export function tombstonesFrom(scan: ScanResult): TombstoneView[] {
  return scan.dependencies.filter(isFlagged).map((entry) => ({
    name: entry.name,
    version: entry.resolvedVersion ?? "unknown",
    lastPublish: entry.lastPublish ?? "unknown",
    reasons: [...entry.reasons],
  }));
}

export function initialProgress(): ProgressState {
  return {
    steps: {
      analyze: { status: "pending" },
      test: { status: "pending" },
      patch: { status: "pending" },
      prove: { status: "pending" },
    },
  };
}

function withStep(state: ProgressState, step: StepName, next: StepState): ProgressState {
  return { ...state, steps: { ...state.steps, [step]: next } };
}

// An unexpected pipeline exception sends only `error`, which would leave its stage "running" forever.
function failRunning(state: ProgressState, reason: string): ProgressState {
  const steps = { ...state.steps };
  for (const step of STEP_ORDER) if (steps[step].status === "running") steps[step] = { status: "failed", reason };
  return { ...state, steps };
}

function withError(state: ProgressState, message: string, detail: string | undefined): ProgressState {
  const next = { ...failRunning(state, message), error: message };
  return detail === undefined ? next : { ...next, errorDetail: detail };
}

export function progressReducer(state: ProgressState, event: JobEvent): ProgressState {
  switch (event.type) {
    case "step": {
      const next: StepState =
        event.status === "failed" && event.reason !== undefined ? failedStep(event) : { status: event.status };
      return withStep(state, event.step, next);
    }
    case "log":
      return state;
    case "done":
      return { ...state, verdict: event.verdict };
    case "error":
      return withError(state, event.message, event.detail);
  }
}

export function downloadLinks(jobId: string): { json: string; markdown: string } {
  const base = `/api/jobs/${encodeURIComponent(jobId)}`;
  return { json: `${base}/report.json`, markdown: `${base}/report.md` };
}

function rowFor(p: EquivalenceReport["properties"][number]): ReportRow {
  return {
    property: p.name,
    cases: p.casesRun,
    mismatches: p.mismatches,
    timeouts: p.timeouts,
    cjs: p.entryPoints.cjs.result,
    esm: p.entryPoints.esm.result,
  };
}

export function reportView(report: EquivalenceReport, jobId = ""): ReportView {
  return {
    verdictText: VERDICT_TEXT[displayVerdict(report)],
    verdictClass: VERDICT_CLASS[displayVerdict(report)],
    coverage: `Functions compared: ${report.functionsCompared} of ${report.functionsTotal}`,
    rows: report.properties.map(rowFor),
    excluded: report.excludedFunctions.map((e) => ({ functionName: e.functionName, reason: e.reason })),
    disclaimer: report.disclaimer,
    downloads: downloadLinks(jobId),
    details: report.properties.flatMap((p) => propertyDetails(p) ?? []),
    stopNotice: report.stoppedAt ? describeStop(report.stoppedAt, report.package.name) : null,
  };
}

export const DETAIL_CAP = 10;
export const MAX_VALUE_LENGTH = 500;
export const SHORTENED_MARKER = "… [shortened]";

const UNKNOWN_VALUE = "[unknown value]";
const WIRE_TAG = "$t";

function isWireRecord(value: unknown): value is { [key: string]: Wire } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function bounded(text: string, maxLength: number): string {
  const limit = Math.max(0, maxLength);
  return text.length <= limit ? text : text.slice(0, limit) + SHORTENED_MARKER;
}

function fullTagged(wire: { [key: string]: Wire }): string {
  switch (wire[WIRE_TAG]) {
    case "undefined":
      return "undefined";
    case "nan":
      return "NaN";
    case "inf":
      return wire.s === -1 ? "-Infinity" : "Infinity";
    case "negzero":
      return "-0";
    case "bigint":
      return `${String(wire.v)}n`;
    case "obj":
      return isWireRecord(wire.v) ? fullPlainObject(wire.v) : UNKNOWN_VALUE;
    case "instance":
      return fullInstance(wire);
    case "unserializable":
      return `[unserializable ${String(wire.type)}]`;
    case "oversize":
      return `[oversize value, ${String(wire.bytes)} bytes]`;
    default:
      return UNKNOWN_VALUE;
  }
}

const PROPERTY_NAME = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

// The codec wraps instance properties in an "obj" tag when one of them is named "$t".
function instanceProperties(v: Wire | undefined): { [key: string]: Wire } | undefined {
  if (!isWireRecord(v)) return undefined;
  if (typeof v[WIRE_TAG] !== "string") return v;
  return v[WIRE_TAG] === "obj" && isWireRecord(v.v) ? v.v : undefined;
}

// An instance with no constructor name gets no prefix, so it cannot be mistaken for one whose constructor is Object.
function fullInstance(wire: { [key: string]: Wire }): string {
  const props = instanceProperties(wire.v);
  if (props === undefined) return UNKNOWN_VALUE;
  const entries = Object.keys(props).map((key) => `${PROPERTY_NAME.test(key) ? key : JSON.stringify(key)}: ${fullWire(props[key]!)}`);
  const body = entries.length === 0 ? "{}" : `{ ${entries.join(", ")} }`;
  const ctor = typeof wire.ctor === "string" ? wire.ctor : "";
  return ctor === "" ? body : `${ctor} ${body}`;
}

function fullPlainObject(wire: { [key: string]: Wire }): string {
  const entries = Object.keys(wire).map((key) => `${JSON.stringify(key)}: ${fullWire(wire[key]!)}`);
  return `{${entries.join(", ")}}`;
}

function fullWire(wire: Wire): string {
  if (wire === null) return "null";
  if (typeof wire === "string") return JSON.stringify(wire);
  if (typeof wire === "number" || typeof wire === "boolean") return String(wire);
  if (Array.isArray(wire)) return `[${wire.map(fullWire).join(", ")}]`;
  if (!isWireRecord(wire)) return UNKNOWN_VALUE;
  return typeof wire[WIRE_TAG] === "string" ? fullTagged(wire) : fullPlainObject(wire);
}

function safely(format: () => string): string {
  try {
    return format();
  } catch {
    return UNKNOWN_VALUE;
  }
}

export function formatWire(value: Wire, maxLength = MAX_VALUE_LENGTH): string {
  return bounded(safely(() => fullWire(value)), maxLength);
}

function fullOutcome(outcome: CallOutcome): string {
  switch (outcome.kind) {
    case "return":
      return `return ${fullWire(outcome.value)}`;
    case "throw":
      return `throw ${String(outcome.name)}: ${String(outcome.message)}`;
    case "timeout":
      return `timeout (${String(outcome.reason)})`;
    case "crash":
      return `crash (exit code ${String(outcome.exitCode)}, signal ${String(outcome.signal)})`;
    case "load-error":
      return `load error: ${String(outcome.message)}`;
    default:
      return "[unknown outcome]";
  }
}

export function formatOutcome(outcome: CallOutcome, maxLength = MAX_VALUE_LENGTH): string {
  return bounded(safely(() => fullOutcome(outcome)), maxLength);
}

export interface MismatchView {
  functionName: string;
  entryPoint: "CJS" | "ESM";
  caseIndex: number;
  input: string;
  originalResult: string;
  patchedResult: string;
}

export interface TimeoutView {
  functionName: string;
  entryPoint: "CJS" | "ESM";
  caseIndex: number;
  side: "Original version" | "Patched version";
  reason: "per-call" | "overall";
}

export interface PropertyDetailView {
  functionName: string;
  mismatchCount: number;
  mismatches: MismatchView[];
  mismatchesNotShown: number;
  timeoutCount: number;
  timeouts: TimeoutView[];
  timeoutsNotShown: number;
}

const ENTRY_POINT_LABEL = { cjs: "CJS", esm: "ESM" } as const;
const ENTRY_POINT_RANK = { cjs: 0, esm: 1 } as const;
const SIDE_LABEL = { original: "Original version", patched: "Patched version" } as const;

function byCaseThenEntryPoint(a: MismatchRecord | TimeoutRecord, b: MismatchRecord | TimeoutRecord): number {
  return a.caseIndex - b.caseIndex || ENTRY_POINT_RANK[a.entryPoint] - ENTRY_POINT_RANK[b.entryPoint];
}

function firstOrdered<T extends MismatchRecord | TimeoutRecord>(records: T[], cap: number): T[] {
  return [...records].sort(byCaseThenEntryPoint).slice(0, Math.max(0, cap));
}

function mismatchView(record: MismatchRecord): MismatchView {
  return {
    functionName: record.functionName,
    entryPoint: ENTRY_POINT_LABEL[record.entryPoint],
    caseIndex: record.caseIndex,
    input: record.input.map((arg) => formatWire(arg)).join(", "),
    originalResult: formatOutcome(record.originalResult),
    patchedResult: formatOutcome(record.patchedResult),
  };
}

function timeoutView(record: TimeoutRecord): TimeoutView {
  return {
    functionName: record.functionName,
    entryPoint: ENTRY_POINT_LABEL[record.entryPoint],
    caseIndex: record.caseIndex,
    side: SIDE_LABEL[record.side],
    reason: record.reason,
  };
}

export function propertyDetails(property: PropertyResult, cap = DETAIL_CAP): PropertyDetailView | null {
  if (property.mismatches === 0 && property.timeouts === 0) return null;
  const { cjs, esm } = property.entryPoints;
  const mismatches = firstOrdered([...cjs.mismatchDetails, ...esm.mismatchDetails], cap).map(mismatchView);
  const timeouts = firstOrdered([...cjs.timeoutDetails, ...esm.timeoutDetails], cap).map(timeoutView);
  return {
    functionName: property.functionName,
    mismatchCount: property.mismatches,
    mismatches,
    mismatchesNotShown: Math.max(0, property.mismatches - mismatches.length),
    timeoutCount: property.timeouts,
    timeouts,
    timeoutsNotShown: Math.max(0, property.timeouts - timeouts.length),
  };
}

export const SAMPLE_CAP = 5;

export interface MismatchSamples {
  rows: MismatchView[];
  shown: number;
  total: number;
}

export function mismatchSamples(report: EquivalenceReport, cap = SAMPLE_CAP): MismatchSamples {
  const limit = Math.max(0, cap);
  const rows = report.properties.flatMap((p) => propertyDetails(p, limit)?.mismatches ?? []).slice(0, limit);
  const total = report.properties.reduce((sum, p) => sum + p.mismatches, 0);
  return { rows, shown: rows.length, total };
}

/**
 * PropertyResult.casesRun counts each seeded input once, while mismatches and timeouts are summed over the
 * CJS and ESM entry points, so one input can count twice. Comparisons are input-and-entry-point pairs.
 */
export interface ComparisonCounts {
  inputs: number;
  comparisons: number;
  mismatches: number;
  timeouts: number;
  functions: number;
  failingFunctions: number;
  /** Distinct inputs with a mismatch, or null when a capped detail list makes the exact count unknowable. */
  mismatchInputs: number | null;
}

function detailsComplete(e: PropertyResult["entryPoints"]["cjs"]): boolean {
  return e.mismatchDetails.length === e.mismatches;
}

function distinctMismatchInputs(properties: PropertyResult[]): number | null {
  let count = 0;
  for (const p of properties) {
    const { cjs, esm } = p.entryPoints;
    if (!detailsComplete(cjs) || !detailsComplete(esm)) return null;
    count += new Set([...cjs.mismatchDetails, ...esm.mismatchDetails].map((r) => r.caseIndex)).size;
  }
  return count;
}

export function comparisonCounts(report: EquivalenceReport): ComparisonCounts {
  const properties = report.properties;
  const sum = (pick: (p: PropertyResult) => number): number => properties.reduce((total, p) => total + pick(p), 0);
  return {
    inputs: sum((p) => p.casesRun),
    comparisons: sum((p) => p.entryPoints.cjs.casesRun + p.entryPoints.esm.casesRun),
    mismatches: sum((p) => p.mismatches),
    timeouts: sum((p) => p.timeouts),
    functions: properties.length,
    failingFunctions: properties.filter((p) => p.mismatches > 0 || p.timeouts > 0).length,
    mismatchInputs: distinctMismatchInputs(properties),
  };
}

function plural(count: number, noun: string): string {
  return count === 1 ? noun : `${noun}s`;
}

function ofTotal(count: number, total: number, noun: string): string {
  return `${count} of ${total} ${plural(total, noun)}`;
}

const GLOSSARY_TERM = /\b[A-Z][a-z]+(?:_[A-Z][a-z]+)+\b/g;

/** Turns glossary terms such as Original_Version, which some pipeline reasons contain, into plain words. */
export function plainTerms(text: string): string {
  return text.replace(GLOSSARY_TERM, (term, offset: number) => {
    const words = term.split("_").join(" ").toLowerCase();
    return offset === 0 ? words.charAt(0).toUpperCase() + words.slice(1) : words;
  });
}

function withFullStop(text: string): string {
  const trimmed = text.trim();
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

export const METHOD_SENTENCE =
  "We run the original and the patched package on the same seeded random inputs and compare the results. This is evidence, not formal proof.";
export const STOPPED_DISCLAIMER = "Random testing is evidence, not formal proof.";
export const BUILD_HELP = "CJS = loaded with require(). ESM = loaded with import. The patch adds the ESM entry, and we test both.";
export const BANNER_FUNCTION_CAP = 3;

export interface VerdictBanner {
  verdictText: ReportView["verdictText"];
  verdictClass: ReportView["verdictClass"];
  lines: string[];
  text: string;
  method: string;
  meaning: string[];
}

type BuildName = "cjs" | "esm";
const BUILD_ORDER: readonly BuildName[] = ["esm", "cjs"];

function failingBuilds(p: PropertyResult, pick: (e: PropertyResult["entryPoints"]["cjs"]) => number): BuildName[] {
  return BUILD_ORDER.filter((b) => pick(p.entryPoints[b]) > 0);
}

function buildCount(p: PropertyResult, b: BuildName, pick: (e: PropertyResult["entryPoints"]["cjs"]) => number): string {
  return `${pick(p.entryPoints[b])} of ${p.entryPoints[b].casesRun}`;
}

function inputsOf(p: PropertyResult, b: BuildName): string {
  return plural(p.entryPoints[b].casesRun, "input");
}

function differencePhrase(p: PropertyResult): string | null {
  const pick = (e: PropertyResult["entryPoints"]["cjs"]): number => e.mismatches;
  const [first, second] = failingBuilds(p, pick) as [BuildName | undefined, BuildName | undefined];
  if (first === undefined) return null;
  const head = `differs in ${buildCount(p, first, pick)} ${inputsOf(p, first)}`;
  if (second === undefined) return `${head} (${ENTRY_POINT_LABEL[first]} build only)`;
  return `${head} with ${ENTRY_POINT_LABEL[first]} and ${buildCount(p, second, pick)} with ${ENTRY_POINT_LABEL[second]}`;
}

function timeoutPhrase(p: PropertyResult): string | null {
  const pick = (e: PropertyResult["entryPoints"]["cjs"]): number => e.timeouts;
  const [first, second] = failingBuilds(p, pick) as [BuildName | undefined, BuildName | undefined];
  if (first === undefined) return null;
  const head = `${buildCount(p, first, pick)} ${inputsOf(p, first)} timed out with ${ENTRY_POINT_LABEL[first]}`;
  return second === undefined ? head : `${head} and ${buildCount(p, second, pick)} with ${ENTRY_POINT_LABEL[second]}`;
}

export function functionDifference(p: PropertyResult): string {
  const differs = differencePhrase(p);
  const timedOut = timeoutPhrase(p);
  if (differs !== null && timedOut !== null) return `${p.functionName} ${differs}; ${timedOut}.`;
  if (differs !== null) return `${p.functionName} ${differs}.`;
  if (timedOut !== null) return `${p.functionName}: ${timedOut}.`;
  return `${p.functionName} failed.`;
}

function isFailing(p: PropertyResult): boolean {
  return p.mismatches > 0 || p.timeouts > 0;
}

function exclusionSentence(report: EquivalenceReport): string[] {
  const k = report.excludedFunctions.length;
  if (k === 0) return [];
  return [`${k} ${plural(k, "function")} ${k === 1 ? "was" : "were"} excluded because the original gave different results on repeated runs.`];
}

function stopSentence(report: EquivalenceReport, stop: StopInput): string {
  const notice = describeStop(stop, report.package.name);
  if (notice.kind === "no-patch-applied") return "No patch applied: the package already supports both require() and import.";
  if (notice.kind === "package-not-found") return "The package was not found in the npm registry.";
  if (notice.kind === "no-testable-exports") return "No testable exports were found in this package.";
  if (notice.kind === "native-addon" || notice.kind === "esm-only" || notice.kind === "load-failed") return notice.message;
  if (isEsmOnlyStop(stop)) {
    return "No patch applied: the package is ESM-only; Reanimator only patches CommonJS-only packages.";
  }
  return `The run stopped at ${STEP_LABEL[stop.step]}: ${withFullStop(plainTerms(stop.reason))}`;
}

const STOP_MEANING: Partial<Record<StopKind, string>> = {
  "no-patch-applied": "There is nothing to install: the package already works with both require() and import, so it needs no patch.",
  "package-not-found": "There is nothing to install: Reanimator could not download the package. Check the name and the version.",
  "esm-only": "There is nothing to install: Reanimator does not patch packages that are already ESM-only.",
  "native-addon":
    "There is nothing to install: the package needs compiled native code, and Reanimator does not build it because install scripts never run in its sandbox.",
  "load-failed": "There is nothing to install: the package failed to load, so nothing could be tested or patched. The technical details are under Details.",
};

function stopMeaning(report: EquivalenceReport, stop: StopInput): string {
  const notice = describeStop(stop, report.package.name);
  const known = STOP_MEANING[notice.kind];
  if (known !== undefined) return known;
  if (isEsmOnlyStop(stop)) return STOP_MEANING["esm-only"]!;
  return `There is nothing to install: the run stopped at ${STEP_LABEL[stop.step]} before a patched package could be compared.`;
}

function failLines(report: EquivalenceReport): string[] {
  const c = report.functionsCompared;
  const failing = sortedPropertyRows(report.properties.filter(isFailing));
  const same = Math.max(0, c - failing.length);
  const head = `${same} of ${c} ${plural(c, "function")} ${c === 1 ? "behaves" : "behave"} identically in the original and the patched version.`;
  const shown = failing.slice(0, BANNER_FUNCTION_CAP).map(functionDifference);
  const more = failing.length - shown.length;
  const tail = more > 0 ? [`And ${more} more ${plural(more, "function")} ${more === 1 ? "differs" : "differ"}.`] : [];
  return [head, ...shown, ...tail, ...exclusionSentence(report)];
}

function passLines(report: EquivalenceReport): string[] {
  const c = report.functionsCompared;
  const inputs = report.properties.reduce((sum, p) => sum + p.casesRun, 0);
  const partial = report.excludedFunctions.length > 0 || c < report.functionsTotal;
  const across = `across ${inputs} ${plural(inputs, "input")}`;
  const head =
    c === 1
      ? `The ${partial ? "compared " : ""}function behaves identically ${across}.`
      : `All ${c} ${partial ? "compared " : ""}functions behave identically ${across} (${report.casesPerProperty} per function).`;
  return [head, ...exclusionSentence(report)];
}

function nothingComparedLines(report: EquivalenceReport): string[] {
  if (report.functionsTotal === 0) return ["No functions were compared because the package exposes no functions to compare."];
  if (report.excludedFunctions.length === 0) return [`No functions were compared out of ${report.functionsTotal}.`];
  return ["No functions were compared.", ...exclusionSentence(report)];
}

function failMeaning(report: EquivalenceReport): string[] {
  const failing = report.properties.filter(isFailing);
  const builds = BUILD_ORDER.filter((b) => failing.some((p) => failingBuilds(p, (e) => e.mismatches + e.timeouts).includes(b)));
  const which =
    builds.length === 2
      ? "Both the CJS and the ESM build of the patched package behave differently from the original."
      : builds.length === 1
        ? `The ${ENTRY_POINT_LABEL[builds[0]!]} build of the patched package behaves differently from the original; the ${ENTRY_POINT_LABEL[builds[0] === "esm" ? "cjs" : "esm"]} build matched.`
        : "The patched package behaves differently from the original.";
  return [which, "The patched package is not verified equivalent. Check the differences under Original vs Patched before you use it."];
}

function meaningFor(report: EquivalenceReport, verdict: DisplayVerdict): string[] {
  const stop = report.stoppedAt ?? null;
  if (stop !== null) return [stopMeaning(report, stop), BUILD_HELP];
  if (verdict === "pass") {
    return [
      "The patched package returned the same results as the original on every sampled input, so it is reasonable to try.",
      "Random inputs cannot cover every case, so run your own tests before you rely on it.",
      BUILD_HELP,
    ];
  }
  if (verdict === "fail") return [...failMeaning(report), BUILD_HELP];
  return ["No function was compared, so there is no evidence either way about the patched package.", BUILD_HELP];
}

function inconclusiveBody(report: EquivalenceReport): string {
  const excluded = report.excludedFunctions.length;
  if (report.functionsTotal === 0) return "no functions were compared because the package exposes no functions to compare.";
  if (excluded === 0) return `no functions were compared out of ${report.functionsTotal}.`;
  return `no functions were compared: ${ofTotal(excluded, report.functionsTotal, "function")} ${excluded === 1 ? "was" : "were"} excluded because the original did not return the same results on two identical runs.`;
}

function bannerVerdict(report: EquivalenceReport): DisplayVerdict {
  if (needsNoPatch(report.stoppedAt)) return "no-patch";
  return report.verdict === "pass" && !(report.functionsCompared >= 1) ? "inconclusive" : report.verdict;
}

function bannerLines(report: EquivalenceReport, verdict: DisplayVerdict): string[] {
  const stop = report.stoppedAt ?? null;
  if (stop !== null) return [stopSentence(report, stop), "Nothing was compared."];
  if (!(report.functionsCompared >= 1)) return nothingComparedLines(report);
  return verdict === "pass" ? passLines(report) : failLines(report);
}

export function verdictBanner(report: EquivalenceReport): VerdictBanner {
  const verdict = bannerVerdict(report);
  const lines = bannerLines(report, verdict);
  const compared = (report.stoppedAt ?? null) === null && report.functionsCompared >= 1;
  const verdictText = VERDICT_TEXT[verdict];
  return {
    verdictText,
    verdictClass: VERDICT_CLASS[verdict],
    lines,
    text: lines.join(" "),
    method: compared ? METHOD_SENTENCE : STOPPED_DISCLAIMER,
    meaning: meaningFor(report, verdict),
  };
}

export type DiffLineKind = "header" | "hunk" | "add" | "remove" | "context";

export interface DiffLineView {
  kind: DiffLineKind;
  text: string;
}

export const DIFF_LINE_CAP = 400;

const DIFF_HEADER = /^(diff |index |--- |\+\+\+ |new file mode|deleted file mode|similarity index|rename (from|to) |old mode|new mode|Binary files)/;

function diffLineKind(line: string): DiffLineKind {
  if (DIFF_HEADER.test(line)) return "header";
  if (line.startsWith("@@")) return "hunk";
  if (line.startsWith("+")) return "add";
  if (line.startsWith("-")) return "remove";
  return "context";
}

export function diffLines(text: string, cap = DIFF_LINE_CAP): { lines: DiffLineView[]; total: number } {
  const all = text.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n");
  const total = text === "" ? 0 : all.length;
  const lines = total === 0 ? [] : all.slice(0, Math.max(0, cap)).map((line) => ({ kind: diffLineKind(line), text: line }));
  return { lines, total };
}

export type PropertyRowGroup = "fail" | "timeout" | "pass";

const GROUP_RANK: Record<PropertyRowGroup, number> = { fail: 0, timeout: 1, pass: 2 };

export function propertyRowGroup(row: Pick<ReportRow, "mismatches" | "timeouts">): PropertyRowGroup {
  if (row.mismatches > 0) return "fail";
  return row.timeouts > 0 ? "timeout" : "pass";
}

export function sortedPropertyRows<T extends Pick<ReportRow, "mismatches" | "timeouts">>(rows: readonly T[]): T[] {
  return rows
    .map((row, index) => ({ row, index }))
    .sort((a, b) => GROUP_RANK[propertyRowGroup(a.row)] - GROUP_RANK[propertyRowGroup(b.row)] || a.index - b.index)
    .map((entry) => entry.row);
}

export const PASSING_VISIBLE_MAX = 5;

/** Passing rows are collapsed unless every row passes and there are few of them. */
export function passingCollapsed(failing: number, passing: number): boolean {
  if (passing === 0) return false;
  return failing > 0 || passing > PASSING_VISIBLE_MAX;
}

export const MISMATCH_ROWS_SHOWN = 5;
export const MISMATCH_OPEN_COUNT = 3;

export interface MismatchGroupView {
  detail: PropertyDetailView;
  open: boolean;
  shown: number;
  stored: number;
  caption: string;
}

export function mismatchGroups(report: EquivalenceReport): MismatchGroupView[] {
  const failing = report.properties.filter(isFailing);
  const ordered = [...failing.filter((p) => p.mismatches > 0), ...failing.filter((p) => p.mismatches === 0)];
  let opened = 0;
  return ordered.map((p) => {
    const detail = propertyDetails(p, MISMATCH_ROWS_SHOWN) as PropertyDetailView;
    const stored = p.entryPoints.cjs.mismatchDetails.length + p.entryPoints.esm.mismatchDetails.length;
    const open = p.mismatches > 0 && opened < MISMATCH_OPEN_COUNT;
    if (open) opened += 1;
    const shown = detail.mismatches.length;
    const capNote = stored < p.mismatches ? ` The report stores ${stored} of the ${p.mismatches} mismatches.` : "";
    return { detail, open, shown, stored, caption: `Showing ${shown} of ${p.mismatches} ${p.mismatches === 1 ? "mismatch" : "mismatches"} for ${p.functionName}.${capNote}` };
  });
}

/** The apparatus sentence for a finished report: the failing stage and reason, or the main cause. */
export function apparatusCause(report: EquivalenceReport): string {
  const stop = report.stoppedAt ?? null;
  if (stop !== null) return `Stopped at ${STEP_LABEL[stop.step]}: ${withFullStop(plainTerms(stop.reason))}`;
  const c = comparisonCounts(report);
  const m = report.functionsCompared;
  if (report.verdict === "fail") {
    const verb = c.mismatches === 0 ? "timed out" : c.timeouts === 0 ? "behaved differently" : "behaved differently or timed out";
    return `Failed: ${c.failingFunctions} of ${m} ${plural(m, "function")} ${verb}.`;
  }
  if (report.verdict === "pass" && m >= 1) return `Alive: ${m} of ${m} ${plural(m, "function")} matched.`;
  return `Inconclusive: ${inconclusiveBody(report)}`;
}

export interface SpecSummary {
  functions: { name: string; parameterCount: number; moduleFormat?: string }[];
}

export interface AnatomyPart {
  name: string;
  state: "compared" | "excluded" | "unprobed";
  reason?: string;
  parameterCount?: number;
}

export interface Anatomy {
  parts: AnatomyPart[];
  total: number;
  compared: number;
  excluded: number;
  unprobed: number;
  coverage: string;
}

function distinct(names: string[]): string[] {
  return [...new Set(names)];
}

export function anatomyFrom(report: EquivalenceReport | null, spec?: SpecSummary): Anatomy {
  const parameterCounts = new Map((spec?.functions ?? []).map((f) => [f.name, f.parameterCount]));
  const withCount = (part: AnatomyPart): AnatomyPart => {
    const count = parameterCounts.get(part.name);
    return count === undefined ? part : { ...part, parameterCount: count };
  };
  const comparedNames = distinct(report?.properties.map((p) => p.functionName) ?? []);
  const excludedParts = (report?.excludedFunctions ?? []).map((e) => ({
    name: e.functionName,
    reason: e.reason,
  }));
  const taken = new Set([...comparedNames, ...excludedParts.map((e) => e.name)]);
  const compared = comparedNames.map((name) => withCount({ name, state: "compared" }));
  const excluded = excludedParts.map(({ name, reason }) =>
    withCount({ name, state: "excluded", reason }),
  );
  const unprobedNames = spec ? distinct(spec.functions.map((f) => f.name)).filter((n) => !taken.has(n)) : [];
  const unnamed = spec || !report ? 0 : Math.max(0, report.functionsTotal - compared.length - excluded.length);
  const unprobed: AnatomyPart[] = [
    ...unprobedNames.map((name) => withCount({ name, state: "unprobed" })),
    ...Array.from({ length: unnamed }, (): AnatomyPart => ({ name: "", state: "unprobed" })),
  ];
  const total = report ? report.functionsTotal : (spec ? distinct(spec.functions.map((f) => f.name)).length : 0);
  const comparedCount = report ? report.functionsCompared : 0;
  return {
    parts: [...compared, ...excluded, ...unprobed],
    total,
    compared: compared.length,
    excluded: excluded.length,
    unprobed: unprobed.length,
    coverage: `Functions compared: ${comparedCount} of ${total}`,
  };
}

export interface StripTick {
  index: number;
  functionName: string;
  result: "pass" | "fail";
  x: number;
  y: number;
  peak: number;
  label: string;
}

export interface StripChart {
  width: number;
  height: number;
  baseline: number;
  ticks: StripTick[];
  empty: boolean;
}

export interface StripChartSize {
  minWidth: number;
  height: number;
  spacing: number;
}

const STRIP_PAD = 16;
const DEFAULT_STRIP_SIZE: StripChartSize = { minWidth: 480, height: 160, spacing: 28 };

function tickLabel(p: PropertyResult): string {
  if (p.result === "pass" || (p.mismatches === 0 && p.timeouts === 0)) return `${p.functionName}: ${RESULT_LABEL[p.result]}`;
  return `${p.functionName}: Fail (${p.mismatches} mismatches, ${p.timeouts} timeouts)`;
}

export function stripChart(properties: PropertyResult[], size: StripChartSize = DEFAULT_STRIP_SIZE): StripChart {
  const { minWidth, height, spacing } = size;
  const count = properties.length;
  const width = Math.max(minWidth, 2 * STRIP_PAD + count * spacing);
  const step = count === 0 ? spacing : Math.max(spacing, (width - 2 * STRIP_PAD) / count);
  const baseline = height * 0.6;
  const peak = height * 0.3;
  const ticks = properties.map((p, index): StripTick => ({
    index,
    functionName: p.functionName,
    result: p.result,
    x: STRIP_PAD + (index + 0.5) * step,
    y: p.result === "pass" ? baseline - peak : baseline + peak,
    peak,
    label: tickLabel(p),
  }));
  return { width, height, baseline, ticks, empty: count === 0 };
}

export function gaugeAngle(value: number, max: number, sweepDegrees = 240): number {
  const minAngle = -sweepDegrees / 2;
  if (!Number.isFinite(value) || !(max > 0)) return minAngle;
  const fraction = Math.min(1, Math.max(0, value / max));
  return fraction * sweepDegrees + minAngle;
}

export type GaugeCounts = "good" | "bad";
export type GaugeColour = "pass" | "warn" | "fail" | "neutral";

/** A "bad" gauge (mismatches, timeouts, failures) is coloured by its complementary good share, 1 - value/total. */
export function gaugeColour(value: number, total: number, counts: GaugeCounts): GaugeColour {
  if (!Number.isFinite(value) || !Number.isFinite(total) || total <= 0) return "neutral";
  const share = Math.min(1, Math.max(0, value / total));
  const good = counts === "good" ? share : 1 - share;
  if (good >= 1) return "pass";
  return good >= 0.5 ? "warn" : "fail";
}

export type PatchChipState = "added" | "modified" | "removed";
export interface PatchChipView {
  name: string;
  path: string;
  state: PatchChipState;
}
const PATCH_CHIP_ORDER: readonly PatchChipState[] = ["added", "modified", "removed"];

export function patchChips(summary: { added: string[]; modified: string[]; removed: string[] } | null | undefined): PatchChipView[] {
  if (summary === null || summary === undefined) return [];
  return PATCH_CHIP_ORDER.flatMap((state) =>
    (summary[state] ?? []).map((path) => ({ name: path.split("/").filter((p) => p !== "").pop() ?? path, path, state })),
  );
}

const PATCH_PROGRESS = {
  pending: { fraction: 0, stopped: false, label: "Waiting" },
  running: { fraction: 0.5, stopped: false, label: "Stitching" },
  succeeded: { fraction: 1, stopped: false, label: "Stitched" },
  failed: { fraction: 0.5, stopped: true, label: "Stopped" },
} as const;

export function patchProgress(step: StepState): { fraction: 0 | 0.5 | 1; stopped: boolean; label: string } {
  return { ...PATCH_PROGRESS[step.status] };
}

export type StationState = "idle" | "active" | "done" | "failed" | "lit" | "cracked" | "sputtering" | "unlit";

export interface Station {
  id: StepName | "alive";
  label: string;
  state: StationState;
  statusText: string;
  connectorLit: boolean;
}

export type AliveLamp = "unlit" | "lit" | "cracked" | "sputtering";
export type ApparatusState = "dormant" | "charging" | "discharging" | "alive" | "failed" | "inconclusive" | "settled";

const STATION_STATE = { pending: "idle", running: "active", succeeded: "done", failed: "failed" } as const;
export const STEP_LABEL: Readonly<Record<StepName, string>> = { analyze: "Analyze", test: "Test", patch: "Patch", prove: "Prove" };
const LAMP_FOR_STATE: Record<ApparatusState, AliveLamp> = {
  dormant: "unlit",
  charging: "unlit",
  discharging: "unlit",
  alive: "lit",
  inconclusive: "sputtering",
  failed: "cracked",
  settled: "unlit",
};
const LAMP_TEXT: Record<AliveLamp, string> = {
  unlit: "Dormant",
  lit: "Alive",
  cracked: "Failed",
  sputtering: "Inconclusive",
};

export function apparatusState(progress: ProgressState, hasJob: boolean): ApparatusState {
  if (!hasJob) return "dormant";
  if (progress.error !== undefined) return "failed";
  if (noPatchStep(progress) !== null) return "settled";
  if (progress.verdict === "pass") return "alive";
  if (progress.verdict === "inconclusive") return "inconclusive";
  if (progress.verdict === "fail") return "failed";
  if (STEP_ORDER.some((step) => progress.steps[step].status === "failed")) return "failed";
  const prove = progress.steps.prove.status;
  if (prove === "running" || prove === "succeeded") return "discharging";
  return "charging";
}

export function aliveLamp(progress: ProgressState, hasJob: boolean): AliveLamp {
  return LAMP_FOR_STATE[apparatusState(progress, hasJob)];
}

export function arcsOn(state: ApparatusState): boolean {
  return state === "charging" || state === "discharging";
}

export function assemblyLine(progress: ProgressState, hasJob: boolean): Station[] {
  const steps: Station[] = STEP_ORDER.map((step, index) => {
    const status = progress.steps[step].status;
    const previous = index === 0 ? undefined : progress.steps[STEP_ORDER[index - 1]!];
    return {
      id: step,
      label: STEP_LABEL[step],
      state: STATION_STATE[status],
      statusText: STATUS_LABEL[status],
      connectorLit: previous?.status === "succeeded",
    };
  });
  const lamp = aliveLamp(progress, hasJob);
  const alive: Station = {
    id: "alive",
    label: "Alive",
    state: lamp,
    statusText: LAMP_TEXT[lamp],
    connectorLit: progress.steps.prove.status === "succeeded",
  };
  return [...steps, alive];
}

export const LAB_IDLE = "Lab idle";

export function labStatusText(progress: ProgressState | null, packageSpec: string): string {
  if (progress === null) return LAB_IDLE;
  const current =
    STEP_ORDER.find((step) => progress.steps[step].status === "running") ??
    STEP_ORDER.find((step) => progress.steps[step].status === "pending");
  return current === undefined ? `Reviving ${packageSpec}` : `Reviving ${packageSpec}: ${STEP_LABEL[current]}`;
}

export async function sha256Hex(bytes: ArrayBuffer, subtle: Pick<SubtleCrypto, 'digest'>): Promise<string> {
  const digest = await subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export interface ResurrectFormFields {
  packageSpec: string;
  seed: string;
  runs: string;
}

export interface JobRequest {
  package: string;
  seed?: number;
  runs?: number;
}

export type ResurrectFormResult =
  | { ok: true; request: JobRequest }
  | { ok: false; errors: { packageSpec?: string; seed?: string; runs?: string } };

// Copied from src/package/package-source.ts because this browser module cannot import it. Property 34 checks they agree.
const NAME_PATTERN = /^(?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/;
const VERSION_PATTERN = /^[\w.+^~<>=*|-]+$/;

const BLANK_SPEC_MESSAGE = "Enter a package name, for example left-pad or left-pad@1.3.0.";
const NOT_NPM_MESSAGE =
  "That is not an npm package name. Only npm packages (name or name@version) are supported in this version.";
const SEED_MESSAGE = "Seed must be a whole number, for example 42, or left blank.";
const RUNS_MESSAGE = "Runs must be a whole number of at least 1, or left blank.";

export function isNpmPackageSpec(input: string): boolean {
  const text = input.trim();
  if (text === "") return false;
  const at = text.lastIndexOf("@");
  const name = at <= 0 ? text : text.slice(0, at);
  if (!NAME_PATTERN.test(name.toLowerCase()) || name !== name.toLowerCase()) return false;
  return at <= 0 || VERSION_PATTERN.test(text.slice(at + 1));
}

function parseOptionalInteger(raw: string, pattern: RegExp, min: number): number | undefined | null {
  const text = raw.trim();
  if (text === "") return undefined;
  if (!pattern.test(text)) return null;
  const value = Number(text);
  return Number.isSafeInteger(value) && value >= min ? value : null;
}

export function validateResurrectForm(fields: ResurrectFormFields): ResurrectFormResult {
  const spec = fields.packageSpec.trim();
  const seed = parseOptionalInteger(fields.seed, /^-?\d+$/, Number.MIN_SAFE_INTEGER);
  const runs = parseOptionalInteger(fields.runs, /^\d+$/, 1);
  const errors: { packageSpec?: string; seed?: string; runs?: string } = {};
  if (spec === "") errors.packageSpec = BLANK_SPEC_MESSAGE;
  else if (!isNpmPackageSpec(spec)) errors.packageSpec = NOT_NPM_MESSAGE;
  if (seed === null) errors.seed = SEED_MESSAGE;
  if (runs === null) errors.runs = RUNS_MESSAGE;
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  const request: JobRequest = { package: spec };
  if (seed !== undefined && seed !== null) request.seed = seed;
  if (runs !== undefined && runs !== null) request.runs = runs;
  return { ok: true, request };
}

export interface HistoryItemView {
  jobId: string;
  package: string;
  statusText: "Running" | "Finished" | "Error";
  verdictText: ReportView["verdictText"] | null;
  verdictClass: ReportView["verdictClass"] | null;
  startedAt: string;
  progressHref: string;
  reportHref: string | null;
}

export type ReportAvailability =
  | { kind: "ready"; report: EquivalenceReport }
  | { kind: "not-ready"; message: string; progressHref: string }
  | { kind: "failed"; message: string };

const STATUS_TEXT = { running: "Running", finished: "Finished", error: "Error" } as const;

function startTime(summary: JobSummary): number {
  const time = Date.parse(summary.startedAt);
  return Number.isNaN(time) ? 0 : time;
}

function summaryVerdict(summary: JobSummary): DisplayVerdict | null {
  if (summary.verdict === null) return null;
  return needsNoPatch(summary.stoppedAt) ? "no-patch" : summary.verdict;
}

function historyItem(summary: JobSummary): HistoryItemView {
  const id = encodeURIComponent(summary.jobId);
  const verdict = summary.status === "finished" ? summaryVerdict(summary) : null;
  return {
    jobId: summary.jobId,
    package: summary.package,
    statusText: STATUS_TEXT[summary.status],
    verdictText: verdict === null ? null : VERDICT_TEXT[verdict],
    verdictClass: verdict === null ? null : VERDICT_CLASS[verdict],
    startedAt: summary.startedAt,
    progressHref: `#/progress/${id}`,
    reportHref: summary.status === "finished" ? `#/report/${id}` : null,
  };
}

export function historyView(summaries: JobSummary[]): HistoryItemView[] {
  return [...summaries].sort((a, b) => startTime(b) - startTime(a)).map(historyItem);
}

export interface LedgerTotals {
  jobs: number;
  passes: number;
  failures: number;
  inconclusive: number;
  noPatch: number;
  errors: number;
  running: number;
  functionsCompared: number;
  functionsTotal: number;
  cases: number;
  mismatches: number;
  timeouts: number;
}

function tally(summaries: JobSummary[], matches: (summary: JobSummary) => boolean): number {
  return summaries.filter(matches).length;
}

function sumTotals(summaries: JobSummary[], key: keyof ReportTotals): number {
  return summaries.reduce((sum, s) => sum + (s.status === "finished" ? (s.totals?.[key] ?? 0) : 0), 0);
}

function finishedWith(verdict: DisplayVerdict): (summary: JobSummary) => boolean {
  return (s) => s.status === "finished" && summaryVerdict(s) === verdict;
}

export function ledgerTotals(summaries: JobSummary[]): LedgerTotals {
  return {
    jobs: summaries.length,
    passes: tally(summaries, finishedWith("pass")),
    failures: tally(summaries, finishedWith("fail")),
    inconclusive: tally(summaries, finishedWith("inconclusive")),
    noPatch: tally(summaries, finishedWith("no-patch")),
    errors: tally(summaries, (s) => s.status === "error"),
    running: tally(summaries, (s) => s.status === "running"),
    functionsCompared: sumTotals(summaries, "functionsCompared"),
    functionsTotal: sumTotals(summaries, "functionsTotal"),
    cases: sumTotals(summaries, "cases"),
    mismatches: sumTotals(summaries, "mismatches"),
    timeouts: sumTotals(summaries, "timeouts"),
  };
}

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const JUST_NOW_MS = 10_000;

export function relativeTime(startedAt: string, now: number): string {
  const time = Date.parse(startedAt);
  if (Number.isNaN(time) || !Number.isFinite(now)) return "at an unknown time";
  const age = now - time;
  if (age < JUST_NOW_MS) return "just now";
  if (age < MINUTE_MS) return "less than a minute ago";
  const [amount, unit] =
    age < HOUR_MS ? [Math.floor(age / MINUTE_MS), "minute"] : age < DAY_MS ? [Math.floor(age / HOUR_MS), "hour"] : [Math.floor(age / DAY_MS), "day"];
  return `${amount} ${plural(amount, unit)} ago`;
}

export function fullTimestamp(startedAt: string): string {
  const time = new Date(startedAt);
  if (Number.isNaN(time.getTime())) return startedAt;
  return `${time.toISOString().slice(0, 10)} ${time.toISOString().slice(11, 19)} UTC`;
}

export const NO_VERDICT_TEXT = { running: "Not yet", error: "None" } as const;

export function ledgerSummary(t: LedgerTotals): string {
  const parts: [number, string][] = [
    [t.passes, "passed"],
    [t.failures, "failed"],
    [t.inconclusive, "inconclusive"],
    [t.noPatch, "no patch needed"],
    [t.errors, t.errors === 1 ? "error" : "errors"],
    [t.running, "running"],
  ];
  const counts = parts.filter(([n]) => n > 0).map(([n, word]) => `${n} ${word}`);
  const jobs = `${t.jobs} ${plural(t.jobs, "job")}${counts.length > 0 ? `: ${counts.join(", ")}` : ""}.`;
  if (t.cases === 0) return jobs;
  return `${jobs} ${t.cases} ${plural(t.cases, "case")} compared, ${t.mismatches} ${t.mismatches === 1 ? "mismatch" : "mismatches"}.`;
}

export interface ShelfGaugeView {
  label: string;
  value: number;
  max: number;
  valueText: string;
  counts: GaugeCounts;
}

export function shelfGauges(t: LedgerTotals): ShelfGaugeView[] {
  if (t.jobs === 0) return [];
  const of = (value: number): string => `${value} of ${t.jobs} ${plural(t.jobs, "job")}`;
  return [
    { label: "Passed", value: t.passes, max: t.jobs, valueText: of(t.passes), counts: "good" },
    { label: "Failed", value: t.failures, max: t.jobs, valueText: of(t.failures), counts: "bad" },
  ];
}

export interface Jar {
  jobId: string;
  label: string;
  state: "glow" | "cracked" | "dim" | "warming";
  verdictText: string;
  href: string;
}

export const SHELF_CAP = 24;

function jarAppearance(summary: JobSummary): Pick<Jar, "state" | "verdictText"> {
  if (summary.status === "running") return { state: "warming", verdictText: "RUNNING" };
  if (summary.status === "error") return { state: "cracked", verdictText: "ERROR" };
  const verdict = summaryVerdict(summary);
  if (verdict === "pass") return { state: "glow", verdictText: "PASS" };
  if (verdict === "no-patch") return { state: "dim", verdictText: VERDICT_TEXT["no-patch"] };
  if (verdict === "fail") return { state: "cracked", verdictText: "FAIL" };
  return { state: "dim", verdictText: "INCONCLUSIVE" };
}

function jarFor(summary: JobSummary): Jar {
  const id = encodeURIComponent(summary.jobId);
  const route = summary.status === "finished" ? "report" : "progress";
  return { jobId: summary.jobId, label: summary.package, ...jarAppearance(summary), href: `#/${route}/${id}` };
}

export function shelfJars(summaries: JobSummary[], cap = SHELF_CAP): { jars: Jar[]; hidden: number } {
  const limit = Math.max(0, Math.floor(cap));
  const newestFirst = [...summaries].sort((a, b) => startTime(b) - startTime(a));
  const jars = newestFirst.slice(0, limit).map(jarFor);
  return { jars, hidden: summaries.length - jars.length };
}

function stepFromSnapshot(s: JobSnapshot["steps"][StepName]): StepState {
  if (s.status === "failed") return failedStep(s);
  return s.reason === undefined ? { status: s.status } : { status: s.status, reason: s.reason };
}

export function progressFromSnapshot(snapshot: JobSnapshot): ProgressState {
  const steps = initialProgress().steps;
  for (const step of STEP_ORDER) {
    steps[step] = stepFromSnapshot(snapshot.steps[step]);
  }
  const state: ProgressState = { steps };
  if (snapshot.verdict !== null) state.verdict = snapshot.verdict;
  if (snapshot.error === null) return state;
  return withError(state, snapshot.error, snapshot.errorDetail);
}

export function reportAvailability(snapshot: JobSnapshot): ReportAvailability {
  if (snapshot.report !== undefined) return { kind: "ready", report: snapshot.report };
  if (snapshot.status === "running") {
    return {
      kind: "not-ready",
      message: "The report is not ready yet. The job is still running.",
      progressHref: `#/progress/${encodeURIComponent(snapshot.jobId)}`,
    };
  }
  return { kind: "failed", message: snapshot.error ?? "The job ended without a report." };
}

export interface LogLineView {
  id: number;
  at: string;
  level: LogLevel;
  step: StepName;
  message: string;
}
export interface LogFilter {
  levels: ReadonlySet<LogLevel>;
  steps: ReadonlySet<StepName>;
}
export function logLines(events: JobEvent[]): LogLineView[] {
  return events.flatMap((event, index): LogLineView[] =>
    event.type === "log"
      ? [{ id: index + 1, at: event.at, level: event.level, step: event.step, message: event.message }]
      : [],
  );
}
export function filterLogs(lines: LogLineView[], filter: LogFilter): LogLineView[] {
  return lines.filter((line) => filter.levels.has(line.level) && filter.steps.has(line.step));
}

export type StopKind =
  | "no-testable-exports"
  | "package-not-found"
  | "no-patch-applied"
  | "native-addon"
  | "esm-only"
  | "load-failed"
  | "step-failed";

export interface StopNotice {
  kind: StopKind;
  step: StepName;
  message: string;
  reason: string;
  /** Raw error text for the collapsed technical details, or null when there is none. */
  detail: string | null;
}

export type StopInput = Pick<StoppedAt, "step" | "reason" | "code" | "detail">;

function packageNameOf(packageSpec: string): string {
  const at = packageSpec.lastIndexOf("@");
  return at > 0 ? packageSpec.slice(0, at) : packageSpec;
}

const KIND_BY_CODE: Readonly<Partial<Record<string, StopKind>>> = {
  "not-found": "package-not-found",
  "no-testable-exports": "no-testable-exports",
  "already-dual": "no-patch-applied",
  "native-addon": "native-addon",
  "esm-only": "esm-only",
  "load-failed": "load-failed",
};

// Fallback for reports written before stop codes existed; it matches the wording those reports used.
function legacyStopKind(step: StepName, reason: string): StopKind {
  if (step === "analyze" && /no testable exports/i.test(reason)) return "no-testable-exports";
  if (step === "analyze" && /not found/i.test(reason)) return "package-not-found";
  if (step === "patch" && /already dual/i.test(reason)) return "no-patch-applied";
  return "step-failed";
}

export function stopKind(stop: Pick<StopInput, "step" | "reason" | "code">): StopKind {
  if (stop.code === undefined) return legacyStopKind(stop.step, stop.reason);
  return KIND_BY_CODE[stop.code] ?? "step-failed";
}

export const NATIVE_ADDON_MESSAGE = "This package contains native code and can't be analyzed.";
export const ESM_ONLY_MESSAGE = "Already ESM-only, nothing to patch.";
export const LOAD_FAILED_MESSAGE = "The package could not be loaded in the sandbox, so its exports could not be read.";

/** True for an ESM-only stop, by code or, in old reports, by the Patch wording. */
export function isEsmOnlyStop(stop: Pick<StopInput, "step" | "reason" | "code">): boolean {
  if (stop.code !== undefined) return stop.code === "esm-only";
  return stop.step === "patch" && /ESM-only/i.test(stop.reason);
}

export function describeStop(stop: StopInput, packageSpec: string): StopNotice {
  const kind = stopKind(stop);
  const messages: Record<StopKind, string> = {
    "no-testable-exports": "No testable exports were found in this package, so there is nothing to compare.",
    "package-not-found": `Package "${packageNameOf(packageSpec)}" was not found in the npm registry. Check the spelling and the version.`,
    "no-patch-applied": "No patch applied: the package already provides both CommonJS and ESM entry points.",
    "native-addon": NATIVE_ADDON_MESSAGE,
    "esm-only": ESM_ONLY_MESSAGE,
    "load-failed": LOAD_FAILED_MESSAGE,
    "step-failed": `Stopped at the ${STEP_LABEL[stop.step]} step: ${plainTerms(stop.reason)}`,
  };
  const detail = stop.detail === undefined || stop.detail === "" ? null : stop.detail;
  return { kind, step: stop.step, message: messages[kind], reason: stop.reason, detail };
}

export type StageCardState = "waiting" | "active" | "done" | "failed" | "settled";

const CARD_STATE: Record<StepStatus, StageCardState> = {
  pending: "waiting",
  running: "active",
  succeeded: "done",
  failed: "failed",
};

export function stageCardState(status: StepStatus): StageCardState {
  return CARD_STATE[status];
}

/** Like stageCardState, but a stop that only means "no patch needed" is shown as settled, not failed. */
export function stageCardFor(step: StepName, state: StepState): StageCardState {
  return isNoPatchStep(step, state) ? "settled" : CARD_STATE[state.status];
}

export const STAGE_STATE_LABEL: Readonly<Record<StageCardState, string>> = {
  waiting: "Waiting",
  active: "Active",
  done: "Done",
  failed: "Failed",
  settled: NO_PATCH_LABEL,
};

export const STAGE_ACTIVITY: Readonly<Record<StepName, string>> = {
  analyze: "Analyzing exports…",
  test: "Generating property tests…",
  patch: "Patching a copy…",
  prove: "Comparing original and patched on seeded inputs…",
};

export interface StageTiming {
  start?: string;
  end?: string;
}

export function stageTimings(events: readonly JobEvent[]): Record<StepName, StageTiming> {
  const timings: Record<StepName, StageTiming> = { analyze: {}, test: {}, patch: {}, prove: {} };
  for (const event of events) {
    if (event.type !== "step") continue;
    if (event.status === "pending") timings[event.step] = {};
    else if (event.status === "running") timings[event.step] = { start: event.at };
    else timings[event.step] = { ...timings[event.step], end: event.at };
  }
  return timings;
}

function epochOf(at: string | undefined): number | null {
  if (at === undefined) return null;
  const ms = Date.parse(at);
  return Number.isNaN(ms) ? null : ms;
}

/** Null when the event timestamps needed for an honest duration are missing. Negative spans from clock skew become 0. */
export function stageDurationMs(status: StepStatus, timing: StageTiming, nowMs: number): number | null {
  const start = epochOf(timing.start);
  if (start === null) return null;
  if (status === "running") return Math.max(0, nowMs - start);
  if (status === "pending") return null;
  const end = epochOf(timing.end);
  return end === null ? null : Math.max(0, end - start);
}

export function jobEnded(events: readonly JobEvent[]): boolean {
  return events.some((event) => event.type === "done" || event.type === "error");
}

function lastEventAt(events: readonly JobEvent[]): string | undefined {
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i]!;
    if (event.type === "step" || event.type === "log") return event.at;
  }
  return undefined;
}

/** Running: server start to now. Ended: server start to the last server timestamp, so client clock skew cannot stretch it. */
export function elapsedMs(startedAt: string, events: readonly JobEvent[], ended: boolean, nowMs: number): number | null {
  const start = epochOf(startedAt);
  if (start === null) return null;
  if (!ended) return Math.max(0, nowMs - start);
  const last = epochOf(lastEventAt(events));
  return last === null ? null : Math.max(0, last - start);
}

export function formatDuration(ms: number): string {
  const total = Math.floor(Math.max(0, ms) / 1000);
  const hours = Math.floor(total / 3600);
  const pad = (n: number): string => String(n).padStart(2, "0");
  const rest = `${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`;
  return hours > 0 ? `${hours}:${rest}` : rest;
}

export function latestLogLine(events: readonly JobEvent[]): LogLineView | null {
  const lines = logLines([...events]);
  return lines[lines.length - 1] ?? null;
}

export interface StageSummary {
  lines: LogLineView[];
  notShown: string[];
}

// shortcut: like describeStop, this matches the wording of src/pipeline/log-messages.ts. Structured Prove results in the events would remove it.
const PROVE_SHOWN = [/^Original determinism check:/, /^Verdict:/, /^Stopped at /];
const PROVE_EXCLUDED = /^Excluded /;

function countLine(count: number, noun: string): string[] {
  return count === 0 ? [] : [`${count} ${noun} line${count === 1 ? "" : "s"} in the log`];
}

export function stageSummary(step: StepName, events: readonly JobEvent[]): StageSummary {
  const lines = logLines([...events]).filter((line) => line.step === step);
  if (step !== "prove") return { lines, notShown: [] };
  const shown = lines.filter((line) => PROVE_SHOWN.some((pattern) => pattern.test(line.message)));
  const rest = lines.filter((line) => !shown.includes(line));
  const excluded = rest.filter((line) => PROVE_EXCLUDED.test(line.message)).length;
  return {
    lines: shown,
    notShown: [...countLine(rest.length - excluded, "property"), ...countLine(excluded, "excluded-function")],
  };
}

// shortcut: like PROVE_SHOWN, this matches acquiredMessage in src/pipeline/log-messages.ts. A structured "acquired" event would remove it.
const ACQUIRED_LINE = /^Acquired (\S+@\S+) from the npm registry\.$/;

/** The resolved name@version from the report or the Acquired log line, otherwise the requested spec. */
export function runSubject(packageSpec: string, events: readonly JobEvent[], report: EquivalenceReport | null): string {
  if (report !== null) return `${report.package.name}@${report.package.version}`;
  for (const event of events) {
    const match = event.type === "log" ? ACQUIRED_LINE.exec(event.message) : null;
    if (match !== null) return match[1]!;
  }
  return packageSpec;
}

export function runTitle(subject: string, ended: boolean): string {
  return ended ? subject : `Reviving ${subject}`;
}

export interface RunFailure {
  step: StepName | null;
  kind: StopKind | "error";
  /** `neutral` for a stop that only means the package needs no patch. */
  tone: "fail" | "neutral";
  text: string;
  /** Raw error text for the collapsed technical details, or null when there is none. */
  detail: string | null;
}

export const INTERNAL_ERROR_SENTENCE = "Reanimator hit an unexpected internal error and stopped. This is a bug in Reanimator, not in the package.";

export function internalErrorDetail(message: string, detail: string | undefined): string {
  if (detail === undefined || detail === "") return message;
  return detail.includes(message) ? detail : `${message}\n${detail}`;
}

export function runFailure(progress: ProgressState, packageSpec: string): RunFailure | null {
  const error = progress.error;
  if (error !== undefined) {
    const step = STEP_ORDER.find((s) => progress.steps[s].status === "failed" && progress.steps[s].reason === error) ?? null;
    const text = step === null ? `The run failed. ${INTERNAL_ERROR_SENTENCE}` : `Failed during ${STEP_LABEL[step]}. ${INTERNAL_ERROR_SENTENCE}`;
    return { step, kind: "error", tone: "fail", text, detail: internalErrorDetail(error, progress.errorDetail) };
  }
  const step = STEP_ORDER.find((s) => progress.steps[s].status === "failed");
  if (step === undefined) return null;
  const state = progress.steps[step];
  const reason = state.reason ?? "";
  const notice = describeStop({ ...state, step, reason }, packageSpec);
  if (isNoPatchStep(step, state)) {
    return { step, kind: notice.kind, tone: "neutral", text: noPatchSentence(step, state), detail: null };
  }
  const text = notice.kind === "step-failed" ? plainTerms(reason) : notice.message;
  return {
    step,
    kind: notice.kind,
    tone: "fail",
    text: text === "" ? `Failed at ${STEP_LABEL[step]}` : `Failed at ${STEP_LABEL[step]}: ${text}`,
    detail: notice.detail,
  };
}

export type ApiFailure = { kind: "network" } | { kind: "http"; status: number; message: string };

export type ApiErrorKind =
  | "unreachable"
  | "job-running"
  | "unsupported-source"
  | "unknown-job"
  | "too-large"
  | "invalid-request"
  | "server-error";

export interface ApiErrorNotice {
  kind: ApiErrorKind;
  message: string;
}

export type ApiContext = "scan" | "start" | "load" | "history";

function httpErrorKind(status: number, message: string, context: ApiContext): ApiErrorKind {
  if (status === 409 && context === "start") return "job-running";
  if (status === 400 && context === "start" && message.includes("only npm is supported")) return "unsupported-source";
  if (status === 404 && context === "load") return "unknown-job";
  if (status === 413 && context === "scan") return "too-large";
  if (status === 400) return "invalid-request";
  return "server-error";
}

export function describeApiError(failure: ApiFailure, context: ApiContext): ApiErrorNotice {
  if (failure.kind === "network") return { kind: "unreachable", message: "The Reanimator server is unreachable." };
  const kind = httpErrorKind(failure.status, failure.message, context);
  const messages: Record<ApiErrorKind, string> = {
    unreachable: "The Reanimator server is unreachable.",
    "job-running": "A resurrection is already running. Wait for it to finish, or open it from the history list.",
    "unsupported-source": "Only npm packages are supported in this version.",
    "unknown-job": "This job is not known to the server. Jobs are kept only until the server restarts.",
    "too-large": "The manifest file is too large to scan.",
    "invalid-request": failure.message,
    "server-error": `The server could not complete the request (status ${failure.status}).`,
  };
  return { kind, message: messages[kind] };
}

export interface RequestState {
  scan: boolean;
  start: boolean;
}

export type RequestAction = { type: "begin" | "end"; request: "scan" | "start" };

export function requestReducer(state: RequestState, action: RequestAction): RequestState {
  return { ...state, [action.request]: action.type === "begin" };
}

export function controlsDisabled(state: RequestState): boolean {
  return state.scan || state.start;
}

export function busyMessage(state: RequestState): string | null {
  if (state.start) return "Starting resurrection...";
  if (state.scan) return "Scanning...";
  return null;
}

export type PlateSlot = "analyze" | "test" | "patch" | "prove" | "apparatus";
export type PlateSource = "Wellcome Collection" | "Biodiversity Heritage Library";

export interface Plate {
  id: string;
  slot: PlateSlot;
  file: string;
  title: string;
  alt: string;
  source: PlateSource;
  sourceUrl: string;
  creator: string;
  rights: string;
  attribution: string;
}

const PLATE_SLOTS: readonly string[] = ["analyze", "test", "patch", "prove", "apparatus"];
const PLATE_SOURCES: readonly string[] = ["Wellcome Collection", "Biodiversity Heritage Library"];
const PLATE_HOSTS = ["wellcomecollection.org", "biodiversitylibrary.org"];
const PLATE_FILE = /^plates\/[A-Za-z0-9._-]+\.(svg|png|jpg|webp)$/;

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

function isPlateUrl(value: unknown): boolean {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && PLATE_HOSTS.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`));
  } catch {
    return false;
  }
}

function toPlate(entry: unknown): Plate | null {
  if (typeof entry !== "object" || entry === null) return null;
  const p = entry as Record<string, unknown>;
  const fileOk = typeof p.file === "string" && PLATE_FILE.test(p.file) && !p.file.includes("..");
  const valid =
    fileOk &&
    PLATE_SLOTS.includes(p.slot as string) &&
    PLATE_SOURCES.includes(p.source as string) &&
    isPlateUrl(p.sourceUrl) &&
    [p.rights, p.title, p.alt, p.creator, p.attribution].every(isNonEmptyString);
  if (!valid) return null;
  return {
    id: isNonEmptyString(p.id) ? p.id : (p.file as string),
    slot: p.slot as PlateSlot,
    file: p.file as string,
    title: p.title as string,
    alt: p.alt as string,
    source: p.source as PlateSource,
    sourceUrl: p.sourceUrl as string,
    creator: p.creator as string,
    rights: p.rights as string,
    attribution: p.attribution as string,
  };
}

export function parsePlates(text: string): Plate[] {
  let manifest: unknown;
  try {
    manifest = JSON.parse(text);
  } catch {
    return [];
  }
  if (typeof manifest !== "object" || manifest === null) return [];
  const { schemaVersion, plates } = manifest as { schemaVersion?: unknown; plates?: unknown };
  if (schemaVersion !== 1 || !Array.isArray(plates)) return [];
  const bySlot = new Map<PlateSlot, Plate>();
  for (const entry of plates) {
    const plate = toPlate(entry);
    if (plate !== null && !bySlot.has(plate.slot)) bySlot.set(plate.slot, plate);
  }
  return [...bySlot.values()];
}
