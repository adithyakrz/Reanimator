import { randomUUID } from "node:crypto";
import type { JobEvent, ResurrectOptions, ResurrectResult, StepName, StepStatus } from "../pipeline/events.js";
import type { EquivalenceReport } from "../report/report.js";

export interface JobSnapshot {
  jobId: string;
  package: string;
  steps: Record<StepName, { status: StepStatus; reason?: string }>;
  report?: EquivalenceReport;
}

export type Resurrect = (options: ResurrectOptions) => Promise<ResurrectResult>;
export type Listener = (id: number, event: JobEvent) => void;

export interface Job {
  id: string;
  packageSpec: string;
  events: JobEvent[];
  finished: boolean;
  snapshot(): JobSnapshot;
  subscribe(listener: Listener): () => void;
}

const STEP_NAMES: StepName[] = ["analyze", "test", "patch", "prove"];

const isTerminal = (e: JobEvent): boolean => e.type === "done" || e.type === "error";

class JobImpl implements Job {
  readonly events: JobEvent[] = [];
  finished = false;
  private report: EquivalenceReport | undefined;
  private readonly steps = Object.fromEntries(
    STEP_NAMES.map((s) => [s, { status: "pending" }]),
  ) as JobSnapshot["steps"];
  private readonly listeners = new Set<Listener>();

  constructor(
    readonly id: string,
    readonly packageSpec: string,
  ) {}

  push(event: JobEvent): void {
    if (this.finished) return;
    this.events.push(event);
    if (event.type === "step") {
      this.steps[event.step] = event.reason === undefined ? { status: event.status } : { status: event.status, reason: event.reason };
    }
    if (isTerminal(event)) this.finished = true;
    const id = this.events.length;
    for (const listener of [...this.listeners]) listener(id, event);
  }

  setReport(report: EquivalenceReport): void {
    this.report = report;
  }

  snapshot(): JobSnapshot {
    const base = { jobId: this.id, package: this.packageSpec, steps: structuredClone(this.steps) };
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
}

export function createJobRunner(resurrect: Resurrect): JobRunner {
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
      job.setReport(result.report);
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
      const job = new JobImpl(randomUUID(), packageSpec);
      jobs.set(job.id, job);
      running = job;
      void run(job, { ...options, packageSpec });
      return job;
    },
    get: (id) => jobs.get(id),
    report: (id) => jobs.get(id)?.snapshot().report,
  };
}
