import { randomUUID } from "node:crypto";
import type { Deliverable, JobEvent, ResurrectOptions, ResurrectResult, StepName } from "../pipeline/events.js";
import type { DeliverableFile } from "../patcher/deliverable.js";
import type { EquivalenceReport, Verdict } from "../report/report.js";
import type { DeliverableView, JobSnapshot, JobStatus, JobSummary, ReportTotals, StepSnapshot } from "./api-types.js";

export type { DeliverableView, JobSnapshot, JobStatus, JobSummary, ReportTotals };

export function reportTotals(report: EquivalenceReport): ReportTotals {
  const sum = (pick: (p: EquivalenceReport["properties"][number]) => number): number =>
    report.properties.reduce((total, p) => total + pick(p), 0);
  return {
    functionsCompared: report.functionsCompared,
    functionsTotal: report.functionsTotal,
    cases: sum((p) => p.casesRun),
    mismatches: sum((p) => p.mismatches),
    timeouts: sum((p) => p.timeouts),
  };
}

export const LOG_CAP = 500;
const CAP_NOTICE = `Log limit of ${LOG_CAP} lines reached. Later log lines are dropped.`;

export type Resurrect = (options: ResurrectOptions) => Promise<ResurrectResult>;
export type Listener = (id: number, event: JobEvent) => void;

export type ArtifactKind = "tarball" | "diff";
export type ArtifactLookup = { ok: true; file: DeliverableFile } | { ok: false; reason: string };

const ARTIFACT_LABEL: Record<ArtifactKind, string> = { tarball: "patched package", diff: "patch diff" };

export function downloadLinks(jobId: string): { tarball: string; diff: string } {
  const base = `/api/jobs/${encodeURIComponent(jobId)}`;
  return { tarball: `${base}/package.tgz`, diff: `${base}/patch.diff` };
}

function noDeliverableReason(report: EquivalenceReport | undefined): string {
  const stop = report?.stoppedAt;
  if (stop === null || stop === undefined) return "No patched package was produced for this job.";
  return `No patched package: the run stopped at ${stop.step}: ${stop.reason}`;
}

export interface Job {
  id: string;
  packageSpec: string;
  events: JobEvent[];
  finished: boolean;
  snapshot(): JobSnapshot;
  artifact(kind: ArtifactKind): ArtifactLookup;
  subscribe(listener: Listener): () => void;
}

const STEP_NAMES: StepName[] = ["analyze", "test", "patch", "prove"];

const isTerminal = (e: JobEvent): boolean => e.type === "done" || e.type === "error";

function stepSnapshot(event: Extract<JobEvent, { type: "step" }>): StepSnapshot {
  const { status, reason, code, detail } = event;
  return {
    status,
    ...(reason === undefined ? {} : { reason }),
    ...(code === undefined ? {} : { code }),
    ...(detail === undefined ? {} : { detail }),
  };
}

class JobImpl implements Job {
  readonly events: JobEvent[] = [];
  finished = false;
  private report: EquivalenceReport | undefined;
  private deliverable: Deliverable | null = null;
  private readonly steps = Object.fromEntries(
    STEP_NAMES.map((s) => [s, { status: "pending" }]),
  ) as JobSnapshot["steps"];
  private readonly listeners = new Set<Listener>();
  private logStored = 0;
  private logsDropped = 0;
  private errorMessage: string | null = null;
  private errorDetail: string | undefined;

  constructor(
    readonly id: string,
    readonly packageSpec: string,
    readonly startedAt: string,
  ) {}

  get status(): JobStatus {
    if (!this.finished) return "running";
    return this.errorMessage === null ? "finished" : "error";
  }

  get verdict(): Verdict | null {
    return this.status === "finished" ? (this.report?.verdict ?? null) : null;
  }

  summary(): JobSummary {
    const report = this.status === "finished" ? this.report : undefined;
    const totals = report === undefined ? null : reportTotals(report);
    const stop = report?.stoppedAt ?? null;
    return {
      jobId: this.id,
      package: this.packageSpec,
      status: this.status,
      verdict: this.verdict,
      startedAt: this.startedAt,
      totals,
      stoppedAt: stop === null ? null : { step: stop.step, reason: stop.reason, ...(stop.code === undefined ? {} : { code: stop.code }) },
    };
  }

  push(event: JobEvent): void {
    if (this.finished) return;
    if (event.type === "log") {
      this.pushLog(event);
      return;
    }
    this.store(event);
  }

  private pushLog(event: Extract<JobEvent, { type: "log" }>): void {
    if (this.logStored < LOG_CAP - 1) {
      this.logStored++;
      this.store(event);
    } else if (this.logStored === LOG_CAP - 1) {
      this.logStored++;
      this.logsDropped++;
      this.store({ type: "log", step: event.step, level: "warn", message: CAP_NOTICE, at: event.at });
    } else {
      this.logsDropped++;
    }
  }

  private store(event: JobEvent): void {
    this.events.push(event);
    if (event.type === "step") this.steps[event.step] = stepSnapshot(event);
    if (event.type === "error") {
      this.errorMessage = event.message;
      this.errorDetail = event.detail;
    }
    if (isTerminal(event)) this.finished = true;
    const id = this.events.length;
    for (const listener of [...this.listeners]) listener(id, event);
  }

  setResult(result: ResurrectResult): void {
    this.report = result.report;
    this.deliverable = result.deliverable ?? null;
  }

  artifact(kind: ArtifactKind): ArtifactLookup {
    if (this.status === "running") return { ok: false, reason: "The job is still running, so there is no patched package yet." };
    if (this.status === "error") return { ok: false, reason: `The job ended with an error, so there is no patched package: ${this.errorMessage}` };
    if (this.deliverable === null) return { ok: false, reason: noDeliverableReason(this.report) };
    const file = this.deliverable[kind];
    if (file === null) {
      const why = this.deliverable.unavailableReason ?? "it was not produced";
      return { ok: false, reason: `The ${ARTIFACT_LABEL[kind]} is not available: ${why}` };
    }
    return { ok: true, file };
  }

  private deliverableView(): DeliverableView | null {
    if (this.status !== "finished" || this.deliverable === null) return null;
    const { tarball, diff, summary, packageRoot, typesCondition, unavailableReason } = this.deliverable;
    const links = downloadLinks(this.id);
    return {
      tarball: tarball === null ? null : { file: tarball.file, bytes: tarball.bytes },
      diff: diff === null ? null : { file: diff.file, bytes: diff.bytes },
      summary: structuredClone(summary),
      packageRoot,
      typesCondition,
      ...(unavailableReason === undefined ? {} : { unavailableReason }),
      downloads: { tarball: tarball === null ? null : links.tarball, diff: diff === null ? null : links.diff },
    };
  }

  snapshot(): JobSnapshot {
    const base = {
      jobId: this.id,
      package: this.packageSpec,
      steps: structuredClone(this.steps),
      startedAt: this.startedAt,
      status: this.status,
      verdict: this.verdict,
      error: this.errorMessage,
      ...(this.errorDetail === undefined ? {} : { errorDetail: this.errorDetail }),
      logsDropped: this.logsDropped,
      deliverable: this.deliverableView(),
    };
    return this.report === undefined ? base : { ...base, report: this.report };
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

export interface JobRunner {
  start(packageSpec: string, options: Omit<ResurrectOptions, "onEvent" | "packageSpec">): Job | null;
  get(id: string): Job | undefined;
  report(id: string): EquivalenceReport | undefined;
  list(): JobSummary[];
}

export function createJobRunner(resurrect: Resurrect, now: () => Date = () => new Date()): JobRunner {
  // shortcut: the job map is unbounded and keeps every event and report until the process exits. Fine for a local single-user tool that runs one job at a time; evict old finished jobs if memory grows.
  const jobs = new Map<string, JobImpl>();
  let running: JobImpl | null = null;

  const finish = (job: JobImpl): void => {
    if (running === job) running = null;
  };

  // The done event is held until the result arrives so the report is downloadable the moment clients see it.
  const run = async (job: JobImpl, options: Omit<ResurrectOptions, "onEvent">): Promise<void> => {
    let heldDone: JobEvent | undefined;
    const onEvent = (e: JobEvent): void => {
      if (e.type === "done") heldDone = e;
      else job.push(e);
    };
    try {
      const result = await resurrect({ ...options, onEvent });
      job.setResult(result);
      job.push(heldDone ?? { type: "error", message: "The pipeline ended without a verdict." });
    } catch (e) {
      job.push({ type: "error", message: e instanceof Error ? e.message : String(e) });
    } finally {
      finish(job);
    }
  };

  return {
    start(packageSpec, options) {
      if (running !== null) return null;
      const job = new JobImpl(randomUUID(), packageSpec, now().toISOString());
      jobs.set(job.id, job);
      running = job;
      void run(job, { ...options, packageSpec });
      return job;
    },
    get: (id) => jobs.get(id),
    report: (id) => jobs.get(id)?.snapshot().report,
    list: () => [...jobs.values()].reverse().map((job) => job.summary()),
  };
}
