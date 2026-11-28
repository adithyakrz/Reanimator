import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { JobStatus, JobSummary, ReportTotals } from "../../src/server/api-types.js";
import { ledgerTotals, shelfJars } from "../../src/web/view-models.js";

const count = fc.nat({ max: 1000 });

const totals: fc.Arbitrary<ReportTotals | null> = fc.option(
  fc.record({
    functionsCompared: count,
    functionsTotal: count,
    cases: count,
    mismatches: count,
    timeouts: count,
  }),
  { nil: null },
);

const baseSummary = fc.record({
  package: fc.string({ minLength: 1, maxLength: 10 }),
  status: fc.constantFrom<JobStatus>("running", "finished", "error"),
  verdict: fc.constantFrom<JobSummary["verdict"]>("pass", "fail", "inconclusive"),
  totals,
});

const summaries: fc.Arbitrary<JobSummary[]> = fc.array(baseSummary, { maxLength: 40 }).chain((items) =>
  fc.shuffledSubarray(items.map((_, i) => i), { minLength: items.length, maxLength: items.length }).map((order) =>
    items.map((item, i) => ({
      ...item,
      verdict: item.status === "finished" ? item.verdict : null,
      jobId: `job-${i}`,
      startedAt: new Date(Date.UTC(2024, 0, 1) + order[i] * 60_000).toISOString(),
    })),
  ),
);

const finished = (list: JobSummary[]) => list.filter((s) => s.status === "finished");
const sum = (list: JobSummary[], key: keyof ReportTotals) =>
  finished(list).reduce((acc, s) => acc + (s.totals?.[key] ?? 0), 0);

describe("ledgerTotals and shelfJars", () => {
  // Feature: reanimator, Property 53: Ledger totals and the shelf equal the data totals
  // **Validates: Requirements 15.27, 15.28, 15.30, 15.32**
  it("ledger totals equal the data totals", () => {
    fc.assert(
      fc.property(summaries, (list) => {
        const t = ledgerTotals(list);
        expect(t.jobs).toBe(list.length);
        expect(t.passes + t.failures + t.inconclusive + t.errors + t.running).toBe(t.jobs);
        expect(t.running).toBe(list.filter((s) => s.status === "running").length);
        expect(t.errors).toBe(list.filter((s) => s.status === "error").length);
        expect(t.passes).toBe(finished(list).filter((s) => s.verdict === "pass").length);
        expect(t.failures).toBe(finished(list).filter((s) => s.verdict === "fail").length);
        expect(t.inconclusive).toBe(finished(list).filter((s) => s.verdict === "inconclusive").length);
        expect(t.functionsCompared).toBe(sum(list, "functionsCompared"));
        expect(t.functionsTotal).toBe(sum(list, "functionsTotal"));
        expect(t.cases).toBe(sum(list, "cases"));
        expect(t.mismatches).toBe(sum(list, "mismatches"));
        expect(t.timeouts).toBe(sum(list, "timeouts"));
      }),
      { numRuns: 100 },
    );
  });

  // Feature: reanimator, Property 53: Ledger totals and the shelf equal the data totals
  // **Validates: Requirements 15.27, 15.28, 15.30, 15.32**
  it("the shelf caps, orders newest first and maps states", () => {
    fc.assert(
      fc.property(summaries, fc.nat({ max: 50 }), (list, cap) => {
        const { jars, hidden } = shelfJars(list, cap);
        expect(jars).toHaveLength(Math.min(cap, list.length));
        expect(hidden).toBe(list.length - jars.length);
        const newest = [...list].sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
        expect(jars.map((j) => j.jobId)).toEqual(newest.slice(0, jars.length).map((s) => s.jobId));
        for (const jar of jars) {
          const source = list.find((s) => s.jobId === jar.jobId)!;
          const expected =
            source.status === "running"
              ? "warming"
              : source.status === "error" || source.verdict === "fail"
                ? "cracked"
                : source.verdict === "pass"
                  ? "glow"
                  : "dim";
          expect(jar.state).toBe(expected);
        }
      }),
      { numRuns: 100 },
    );
  });

  it("an empty list gives zero totals and no jars", () => {
    const t = ledgerTotals([]);
    expect(Object.values(t).every((v) => v === 0)).toBe(true);
    expect(shelfJars([])).toEqual({ jars: [], hidden: 0 });
  });
});
