/** Pipeline event and option types shared by the pipeline, CLI and server. */
import type { EquivalenceReport, StepName, Verdict } from "../report/report.js";
import type { SandboxLimits } from "../sandbox/sandbox.js";

export type { StepName };

export type StepStatus = "pending" | "running" | "succeeded" | "failed";

export type JobEvent =
  | { type: "step"; step: StepName; status: StepStatus; reason?: string; at: string }
  | { type: "done"; verdict: Verdict; reportPaths: { json: string; markdown: string } }
  | { type: "error"; message: string };

export interface ResurrectOptions {
  /** 'name' or 'name@version'. */
  packageSpec: string;
  outDir: string;
  seed?: number;
  /** Cases per function; default 100. */
  runs?: number;
  limits?: Partial<SandboxLimits>;
  onEvent?: (e: JobEvent) => void;
}

export interface ResurrectResult {
  report: EquivalenceReport;
  jobDir: string;
}
