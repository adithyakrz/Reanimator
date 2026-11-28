import type { EquivalenceReport, StepName, Verdict } from "../report/report.js";
import type { SandboxLimits } from "../sandbox/sandbox.js";

export type { StepName };

export type StepStatus = "pending" | "running" | "succeeded" | "failed";

export type LogLevel = "info" | "warn" | "error";

export type JobEvent =
  | { type: "step"; step: StepName; status: StepStatus; reason?: string; at: string }
  | { type: "log"; step: StepName; level: LogLevel; message: string; at: string }
  | { type: "done"; verdict: Verdict; reportPaths: { json: string; markdown: string } }
  | { type: "error"; message: string };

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
}
