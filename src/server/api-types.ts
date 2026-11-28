import type { StepName, StepStatus } from "../pipeline/events.js";
import type { EquivalenceReport, Verdict } from "../report/report.js";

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
}

export interface JobSnapshot {
  jobId: string;
  package: string;
  steps: Record<StepName, { status: StepStatus; reason?: string }>;
  report?: EquivalenceReport;
  startedAt: string;
  status: JobStatus;
  verdict: Verdict | null;
  error: string | null;
  logsDropped: number;
}
