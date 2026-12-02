import type { PatchSummary } from "../patcher/tree-diff.js";
import type { StepName, StepStatus } from "../pipeline/events.js";
import type { EquivalenceReport, StopCode, StoppedAt, Verdict } from "../report/report.js";

export type JobStatus = "running" | "finished" | "error";

export interface ReportTotals {
  functionsCompared: number;
  functionsTotal: number;
  cases: number;
  mismatches: number;
  timeouts: number;
}

export interface JobSummary {
  jobId: string;
  package: string;
  status: JobStatus;
  verdict: Verdict | null;
  startedAt: string;
  totals: ReportTotals | null;
  /** Where a finished run stopped, so the ledger can tell a run that needs no patch from a failure. */
  stoppedAt?: Pick<StoppedAt, "step" | "reason" | "code"> | null;
}

export interface StepSnapshot {
  status: StepStatus;
  reason?: string;
  code?: StopCode;
  detail?: string;
}

export interface JobSnapshot {
  jobId: string;
  package: string;
  steps: Record<StepName, StepSnapshot>;
  report?: EquivalenceReport;
  startedAt: string;
  status: JobStatus;
  verdict: Verdict | null;
  error: string | null;
  /** Raw error text for an unexpected error, when the pipeline provided one. */
  errorDetail?: string;
  logsDropped: number;
  /** Null while running, on errors, and for runs that stopped at or before Patch. */
  deliverable: DeliverableView | null;
}

export interface DeliverableView {
  tarball: { file: string; bytes: number } | null;
  diff: { file: string; bytes: number } | null;
  /** Paths are relative to the package root. */
  summary: PatchSummary;
  packageRoot: string;
  typesCondition: boolean;
  unavailableReason?: string;
  downloads: { tarball: string | null; diff: string | null };
}
