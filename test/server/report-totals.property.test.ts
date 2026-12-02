import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { ResurrectOptions } from "../../src/pipeline/events.js";
import type { EntryPointResult, EquivalenceReport, PropertyResult, Verdict } from "../../src/report/report.js";
import { DISCLAIMER } from "../../src/report/report.js";
import { createJobRunner, reportTotals } from "../../src/server/jobs.js";

const text = fc.string({ minLength: 1, maxLength: 12 });
const count = fc.nat({ max: 500 });
const outcome = fc.constantFrom<"pass" | "fail">("pass", "fail");

const entryPoint: fc.Arbitrary<EntryPointResult> = fc.record({
  casesRun: count,
  mismatches: count,
  timeouts: count,
  result: outcome,
  mismatchDetails: fc.constant([]),
  timeoutDetails: fc.constant([]),
});

const property: fc.Arbitrary<PropertyResult> = fc.record({
  name: text,
  functionName: text,
  casesRun: count,
  mismatches: count,
  timeouts: count,
  result: outcome,
  entryPoints: fc.record({ cjs: entryPoint, esm: entryPoint }),
});

const report: fc.Arbitrary<EquivalenceReport> = fc.record({
  schemaVersion: fc.constant(1 as const),
  package: fc.record({ name: text, version: text }),
  generatedAt: fc.constant("2024-01-01T00:00:00.000Z"),
  seed: fc.integer(),
  seedSource: fc.constantFrom<"user" | "generated">("user", "generated"),
  casesPerProperty: count,
  verdict: fc.constantFrom<Verdict>("pass", "fail", "inconclusive"),
  stoppedAt: fc.constant(null),
  functionsTotal: count,
  functionsCompared: count,
  properties: fc.array(property, { maxLength: 8 }),
  excludedFunctions: fc.array(fc.record({ functionName: text, reason: text }), { maxLength: 6 }),
  excludedNote: fc.constant(""),
  warnings: fc.constant([]),
  disclaimer: fc.constant(DISCLAIMER),
});

const sumOf = (r: EquivalenceReport, pick: (p: PropertyResult) => number): number =>
  r.properties.reduce((total, p) => total + pick(p), 0);

const options = { outDir: "out" } as Omit<ResurrectOptions, "onEvent" | "packageSpec">;

const settle = async (finished: () => boolean): Promise<void> => {
  for (let i = 0; i < 100 && !finished(); i++) await new Promise((resolve) => setImmediate(resolve));
};

// Feature: reanimator, Property 54: Report totals equal the report sums
// **Validates: Requirements 15.29, 15.32**
describe("Property 54: Report totals equal the report sums", () => {
  it("reportTotals returns the report fields and the sums over the properties", () => {
    fc.assert(
      fc.property(report, (r) => {
        expect(reportTotals(r)).toEqual({
          functionsCompared: r.functionsCompared,
          functionsTotal: r.functionsTotal,
          cases: sumOf(r, (p) => p.casesRun),
          mismatches: sumOf(r, (p) => p.mismatches),
          timeouts: sumOf(r, (p) => p.timeouts),
        });
      }),
      { numRuns: 100 },
    );
  });

  it("JobRunner.list returns the totals for a finished job and null for running and errored jobs", async () => {
    await fc.assert(
      fc.asyncProperty(report, async (r) => {
        const done = (o: ResurrectOptions) => {
          o.onEvent?.({ type: "done", verdict: r.verdict, reportPaths: { json: "r.json", markdown: "r.md" } });
          return Promise.resolve({ report: r, jobDir: "dir" });
        };

        const finishedRunner = createJobRunner(done);
        const finishedJob = finishedRunner.start("a@1.0.0", options);
        await settle(() => finishedJob?.finished === true);
        expect(finishedRunner.list()[0]?.totals).toEqual(reportTotals(r));

        const runningRunner = createJobRunner(() => new Promise(() => undefined));
        runningRunner.start("a@1.0.0", options);
        expect(runningRunner.list()[0]?.totals).toBeNull();

        const errorRunner = createJobRunner(() => Promise.reject(new Error("boom")));
        const errorJob = errorRunner.start("a@1.0.0", options);
        await settle(() => errorJob?.finished === true);
        expect(errorRunner.list()[0]).toMatchObject({ status: "error", totals: null });
      }),
      { numRuns: 100 },
    );
  });

  it("JobRunner.list carries the stop step, reason and code of a finished job, and null otherwise", async () => {
    await fc.assert(
      fc.asyncProperty(report, async (r) => {
        const runner = createJobRunner((o: ResurrectOptions) => {
          o.onEvent?.({ type: "done", verdict: r.verdict, reportPaths: { json: "r.json", markdown: "r.md" } });
          return Promise.resolve({ report: r, jobDir: "dir" });
        });
        const job = runner.start("a@1.0.0", options);
        await settle(() => job?.finished === true);
        const stop = r.stoppedAt;
        const expected = stop === null ? null : { step: stop.step, reason: stop.reason, ...(stop.code === undefined ? {} : { code: stop.code }) };
        expect(runner.list()[0]?.stoppedAt).toEqual(expected);

        const runningRunner = createJobRunner(() => new Promise(() => undefined));
        runningRunner.start("a@1.0.0", options);
        expect(runningRunner.list()[0]?.stoppedAt).toBeNull();
      }),
      { numRuns: 100 },
    );
  });
});
