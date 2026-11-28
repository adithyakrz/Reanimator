import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { JobEvent, ResurrectOptions, ResurrectResult, StepName } from "../../src/pipeline/events.js";
import type { Verdict } from "../../src/report/report.js";
import { createJobRunner, type Job, type JobSnapshot } from "../../src/server/jobs.js";
import { initialProgress, progressFromSnapshot, progressReducer, reportAvailability } from "../../src/web/view-models.js";
import { fakeResurrectResult } from "../doubles/fake-cli-deps.js";

type Terminal = { kind: "none" } | { kind: "done"; verdict: Verdict } | { kind: "error"; message: string };

const at = "2024-06-07T00:00:00.000Z";
const stepArb = fc.constantFrom<StepName>("analyze", "test", "patch", "prove");
const reasonArb = fc.string({ minLength: 0, maxLength: 20 });

const stepEventArb: fc.Arbitrary<JobEvent> = fc.oneof(
  fc.record({
    type: fc.constant("step" as const),
    step: stepArb,
    status: fc.constantFrom("pending" as const, "running" as const, "succeeded" as const),
    at: fc.constant(at),
  }),
  fc.record({
    type: fc.constant("step" as const),
    step: stepArb,
    status: fc.constant("failed" as const),
    reason: reasonArb,
    at: fc.constant(at),
  }),
  fc.record({ type: fc.constant("step" as const), step: stepArb, status: fc.constant("failed" as const), at: fc.constant(at) }),
);

const terminalArb: fc.Arbitrary<Terminal> = fc.oneof(
  fc.constant<Terminal>({ kind: "none" }),
  fc.constantFrom<Verdict>("pass", "fail", "inconclusive").map((verdict): Terminal => ({ kind: "done", verdict })),
  fc.string({ minLength: 1, maxLength: 30 }).map((message): Terminal => ({ kind: "error", message })),
);

const scenarioArb = fc.record({ steps: fc.array(stepEventArb, { maxLength: 12 }), terminal: terminalArb });

const terminalEvent = (terminal: Terminal): JobEvent[] => {
  if (terminal.kind === "done") {
    return [{ type: "done", verdict: terminal.verdict, reportPaths: { json: "r.json", markdown: "r.md" } }];
  }
  return terminal.kind === "error" ? [{ type: "error", message: terminal.message }] : [];
};

const nextMacrotask = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

function waitUntilFinished(job: Job): Promise<void> {
  if (job.finished) return Promise.resolve();
  return new Promise((resolve) => {
    const unsubscribe = job.subscribe(() => {
      if (job.finished) {
        unsubscribe();
        resolve();
      }
    });
  });
}

function scriptedResurrect(steps: JobEvent[], terminal: Terminal) {
  return (options: ResurrectOptions): Promise<ResurrectResult> => {
    for (const event of steps) options.onEvent?.(event);
    if (terminal.kind === "none") return new Promise(() => undefined);
    if (terminal.kind === "error") return Promise.reject(new Error(terminal.message));
    options.onEvent?.(terminalEvent(terminal)[0]!);
    return Promise.resolve(fakeResurrectResult(terminal.verdict));
  };
}

async function snapshotOf(steps: JobEvent[], terminal: Terminal): Promise<JobSnapshot> {
  const runner = createJobRunner(scriptedResurrect(steps, terminal));
  const job = runner.start("pkg@1.0.0", { outDir: "out" })!;
  if (terminal.kind !== "none") await waitUntilFinished(job);
  await nextMacrotask();
  return job.snapshot();
}

const fold = (events: JobEvent[], from = initialProgress()) => events.reduce(progressReducer, from);

// Feature: reanimator, Property 39: A restored job matches the job as watched
// **Validates: Requirements 14.21, 14.22, 14.24**
describe("Property 39: A restored job matches the job as watched", () => {
  it("restores the folded progress, is stable under replay, and reports availability by job state", async () => {
    await fc.assert(
      fc.asyncProperty(scenarioArb, async ({ steps, terminal }) => {
        const events = [...steps, ...terminalEvent(terminal)];
        const snapshot = await snapshotOf(steps, terminal);

        const restored = progressFromSnapshot(snapshot);
        expect(restored).toEqual(fold(events));
        expect(fold(events, restored)).toEqual(restored);

        const availability = reportAvailability(snapshot);
        if (terminal.kind === "done") {
          expect(availability).toEqual({ kind: "ready", report: snapshot.report });
        } else if (terminal.kind === "none") {
          expect(availability.kind).toBe("not-ready");
          expect(availability).toMatchObject({ progressHref: `#/progress/${encodeURIComponent(snapshot.jobId)}` });
        } else {
          expect(availability).toEqual({ kind: "failed", message: terminal.message });
        }
      }),
      { numRuns: 100 },
    );
  });
});
