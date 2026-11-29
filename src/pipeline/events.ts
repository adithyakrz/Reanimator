import type { EquivalenceReport, StepName, StopCode, Verdict } from "../report/report.js";
import type { Deliverable } from "../patcher/deliverable.js";
import type { SandboxLimits } from "../sandbox/sandbox.js";

export type { Deliverable };

export type { StepName };

export type StepStatus = "pending" | "running" | "succeeded" | "failed";

export type LogLevel = "info" | "warn" | "error";

export type { StopCode };

export type JobEvent =
  | { type: "step"; step: StepName; status: StepStatus; reason?: string; code?: StopCode; detail?: string; at: string }
  | { type: "log"; step: StepName; level: LogLevel; message: string; at: string }
  | { type: "done"; verdict: Verdict; reportPaths: { json: string; markdown: string } }
  | { type: "error"; message: string; detail?: string };

export interface ResurrectOptions {
  packageSpec: string;
  outDir: string;
  seed?: number;
  runs?: number;
  limits?: Partial<SandboxLimits>;
  onEvent?: (e: JobEvent) => void;
}

export interface ResurrectResult {
  report: EquivalenceReport;
  jobDir: string;
  /** Null when the run stopped at or before Patch. */
  deliverable?: Deliverable | null;
}
