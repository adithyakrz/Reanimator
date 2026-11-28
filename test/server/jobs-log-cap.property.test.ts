import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { JobEvent, StepName } from "../../src/pipeline/events.js";
import { LOG_CAP, createJobRunner, type Job } from "../../src/server/jobs.js";

const steps: StepName[] = ["analyze", "test", "patch", "prove"];
const at = "2024-01-01T00:00:00.000Z";

const logEvent = fc.record({
  type: fc.constant("log" as const),
  step: fc.constantFrom(...steps),
  level: fc.constantFrom("info" as const, "warn" as const, "error" as const),
  message: fc.string({ maxLength: 20 }),
  at: fc.constant(at),
});
const stepEvent = fc.record({
  type: fc.constant("step" as const),
  step: fc.constantFrom(...steps),
  status: fc.constantFrom("running" as const, "succeeded" as const, "failed" as const),
  at: fc.constant(at),
});
const terminal = fc.constantFrom<JobEvent>(
  { type: "done", verdict: "pass", reportPaths: { json: "r.json", markdown: "r.md" } },
  { type: "error", message: "boom" },
);

const sequence = fc.record({
  body: fc.array(fc.oneof({ weight: 3, arbitrary: logEvent }, { weight: 1, arbitrary: stepEvent }), { maxLength: 40 }),
  extraLogs: fc.constantFrom(0, 0, LOG_CAP - 2, LOG_CAP - 1, LOG_CAP, LOG_CAP + 1, LOG_CAP + 137),
  end: terminal,
});

const runJob = async (events: JobEvent[]): Promise<Job> => {
  const runner = createJobRunner(async (options) => {
    await Promise.resolve();
    for (const event of events) options.onEvent?.(event);
    return { report: {} } as never;
  });
  const job = runner.start("pkg", {} as never);
  if (job === null) throw new Error("job did not start");
  await new Promise<void>((resolve) => {
    const stop = job.subscribe((_id, event) => {
      if (event.type === "done" || event.type === "error") {
        stop();
        resolve();
      }
    });
  });
  return job;
};

const isLog = (e: JobEvent): boolean => e.type === "log";

// Feature: reanimator, Property 48: The log cap bounds stored events and counts the rest
// **Validates: Requirements 16.10, 16.11, 16.12**
describe("Property 48: The log cap bounds stored events and counts the rest", () => {
  it("stores at most LOG_CAP log events, counts the rest, and keeps every step and terminal event", async () => {
    await fc.assert(
      fc.asyncProperty(sequence, async ({ body, extraLogs, end }) => {
        const extra = Array.from({ length: extraLogs }, (_, i): JobEvent => ({ type: "log", step: "test", level: "info", message: `x${i}`, at }));
        const input = [...body, ...extra, end];
        const arrived = input.filter(isLog);
        const job = await runJob(input);
        const stored = job.events;
        const storedLogs = stored.filter(isLog);

        expect(storedLogs.length).toBeLessThanOrEqual(LOG_CAP);
        const kept = LOG_CAP - 1;
        if (arrived.length > kept) {
          expect(storedLogs.slice(0, kept)).toEqual(arrived.slice(0, kept));
          expect(storedLogs[kept]).toMatchObject({ type: "log", level: "warn" });
          expect(storedLogs).toHaveLength(LOG_CAP);
          expect(job.snapshot().logsDropped).toBe(arrived.length - kept);
        } else {
          expect(storedLogs).toEqual(arrived);
          expect(job.snapshot().logsDropped).toBe(0);
        }

        expect(stored.filter((e) => !isLog(e))).toEqual(input.filter((e) => !isLog(e)));
        expect(stored.at(-1)?.type).toBe(end.type);

        const withoutLogs = await runJob(input.filter((e) => !isLog(e)));
        expect(job.snapshot().steps).toEqual(withoutLogs.snapshot().steps);
        expect(job.finished).toBe(withoutLogs.finished);
      }),
      { numRuns: 100 },
    );
  });

  it("notifies listeners with contiguous ids from 1 to the number of stored events", async () => {
    const received: number[] = [];
    const runner = createJobRunner(async (options) => {
      await Promise.resolve();
      for (let i = 0; i < LOG_CAP + 20; i++) options.onEvent?.({ type: "log", step: "test", level: "info", message: "m", at });
      options.onEvent?.({ type: "error", message: "boom" });
      return { report: {} } as never;
    });
    const job = runner.start("pkg", {} as never);
    await new Promise<void>((resolve) => {
      job?.subscribe((id, event) => {
        received.push(id);
        if (event.type === "error") resolve();
      });
    });
    expect(received).toEqual(Array.from({ length: job?.events.length ?? 0 }, (_, i) => i + 1));
    expect(job?.events).toHaveLength(LOG_CAP + 1);
  });
});
