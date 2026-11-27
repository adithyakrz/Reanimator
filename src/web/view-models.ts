/** Pure Dashboard view models. No DOM or server imports, so they run in the browser and in tests. */
import type { JobEvent, StepStatus } from "../pipeline/events.js";
import { DISCLAIMER } from "../report/report.js";
import type { EquivalenceReport, StepName, Verdict } from "../report/report.js";
import type { ScanEntry, ScanResult } from "../scanner/scanner.js";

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
}

export interface ProgressState {
  steps: Record<StepName, StepState>;
  verdict?: Verdict;
  error?: string;
}

export interface ReportRow {
  property: string;
  cases: number;
  mismatches: number;
  timeouts: number;
  cjs: "pass" | "fail";
  esm: "pass" | "fail";
}

export interface ReportView {
  verdictText: "PASS" | "FAIL" | "INCONCLUSIVE";
  verdictClass: "verdict-pass" | "verdict-fail" | "verdict-inconclusive";
  coverage: string;
  rows: ReportRow[];
  excluded: { functionName: string; reason: string }[];
  disclaimer: string;
  downloads: { json: string; markdown: string };
}

const VERDICT_TEXT = { pass: "PASS", fail: "FAIL", inconclusive: "INCONCLUSIVE" } as const;
const VERDICT_CLASS = {
  pass: "verdict-pass",
  fail: "verdict-fail",
  inconclusive: "verdict-inconclusive",
} as const;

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

export function progressReducer(state: ProgressState, event: JobEvent): ProgressState {
  switch (event.type) {
    case "step": {
      const next: StepState =
        event.status === "failed" && event.reason !== undefined
          ? { status: event.status, reason: event.reason }
          : { status: event.status };
      return withStep(state, event.step, next);
    }
    case "done":
      return { ...state, verdict: event.verdict };
    case "error":
      return { ...state, error: event.message };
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
    verdictText: VERDICT_TEXT[report.verdict],
    verdictClass: VERDICT_CLASS[report.verdict],
    coverage: `Functions compared: ${report.functionsCompared} of ${report.functionsTotal}`,
    rows: report.properties.map(rowFor),
    excluded: report.excludedFunctions.map((e) => ({ functionName: e.functionName, reason: e.reason })),
    disclaimer: DISCLAIMER,
    downloads: downloadLinks(jobId),
  };
}
