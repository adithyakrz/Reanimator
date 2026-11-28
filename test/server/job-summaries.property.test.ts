import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { ResurrectOptions, ResurrectResult } from "../../src/pipeline/events.js";
import type { Verdict } from "../../src/report/report.js";
import { createJobRunner, type Job } from "../../src/server/jobs.js";
import { fakeResurrectResult } from "../doubles/fake-cli-deps.js";

type Outcome = { kind: "report"; verdict: Verdict } | { kind: "throw"; message: string } | { kind: "pending" };

const verdictArb = fc.constantFrom<Verdict>("pass", "fail", "inconclusive");
const settledArb = fc.oneof(
  verdictArb.map((verdict): Outcome => ({ kind: "report", verdict })),
  fc.string({ minLength: 1, maxLength: 20 }).map((message): Outcome => ({ kind: "throw", message })),
);
const specArb = fc.stringMatching(/^[a-z][a-z0-9-]{0,10}(@[0-9]\.[0-9]\.[0-9])?$/);
const scenarioArb = fc.record({
  settled: fc.array(fc.tuple(specArb, settledArb), { maxLength: 6 }),
  last: fc.option(specArb, { nil: undefined }),
  times: fc.array(fc.integer({ min: 0, max: 4_000_000_000_000 }), { minLength: 7, maxLength: 7 }),
});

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

function scriptedResurrect(outcomes: Outcome[]) {
  let call = 0;
  return (options: ResurrectOptions): Promise<ResurrectResult> => {
    const outcome = outcomes[call++]!;
    if (outcome.kind === "pending") return new Promise(() => undefined);
    if (outcome.kind === "throw") return Promise.reject(new Error(outcome.message));
    options.onEvent?.({ type: "done", verdict: outcome.verdict, reportPaths: { json: "r.json", markdown: "r.md" } });
    return Promise.resolve(fakeResurrectResult(outcome.verdict));
  };
}

describe("job summaries", () => {
  it("a new runner returns an empty list", () => {
    expect(createJobRunner(scriptedResurrect([])).list()).toEqual([]);
  });

  // Feature: reanimator, Property 37: Job summaries reflect the job history
  // **Validates: Requirements 14.15, 14.16, 14.17, 14.25**
  it("Property 37: Job summaries reflect the job history", async () => {
    await fc.assert(
      fc.asyncProperty(scenarioArb, async ({ settled, last, times }) => {
        const outcomes: Outcome[] = [...settled.map(([, o]) => o), ...(last === undefined ? [] : [{ kind: "pending" } as Outcome])];
        const specs = [...settled.map(([spec]) => spec), ...(last === undefined ? [] : [last])];
        let tick = 0;
        const runner = createJobRunner(scriptedResurrect(outcomes), () => new Date(times[tick++]!));
        expect(runner.list()).toEqual([]);

        const jobs: Job[] = [];
        for (const spec of specs) {
          const job = runner.start(spec, { outDir: "out" });
          expect(job).not.toBeNull();
          jobs.push(job!);
          if (outcomes[jobs.length - 1]!.kind !== "pending") await waitUntilFinished(job!);
          await nextMacrotask();
        }

        const summaries = runner.list();
        expect(summaries).toHaveLength(jobs.length);
        jobs.forEach((job, i) => {
          const summary = summaries[jobs.length - 1 - i]!;
          const outcome = outcomes[i]!;
          const status = outcome.kind === "report" ? "finished" : outcome.kind === "throw" ? "error" : "running";
          const verdict = outcome.kind === "report" ? outcome.verdict : null;
          const startedAt = new Date(times[i]!).toISOString();
          expect(summary).toMatchObject({ jobId: job.id, package: specs[i], status, verdict, startedAt });
          expect(job.snapshot()).toMatchObject({ status, verdict, startedAt });
        });
      }),
      { numRuns: 100 },
    );
  });
});
