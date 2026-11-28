import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { JobSummary } from "../../src/server/api-types.js";
import { historyView } from "../../src/web/view-models.js";

const VERDICT_TEXT = { pass: "PASS", fail: "FAIL", inconclusive: "INCONCLUSIVE" } as const;

const summary: fc.Arbitrary<JobSummary> = fc.record({
  jobId: fc.string({ minLength: 1, maxLength: 12 }),
  package: fc.string({ minLength: 1, maxLength: 20 }),
  status: fc.constantFrom("running", "finished", "error" as const),
  verdict: fc.constantFrom("pass", "fail", "inconclusive", null),
  startedAt: fc.integer({ min: 0, max: 20 }).map((n) => new Date(Date.UTC(2024, 0, 1, 0, 0, n)).toISOString()),
  totals: fc.constant(null),
});

const summaries = fc.uniqueArray(summary, { selector: (s) => s.jobId, maxLength: 15 });

describe("historyView", () => {
  // Feature: reanimator, Property 38: History view model lists every job with correct links
  // **Validates: Requirements 14.18, 14.19, 14.20**
  it("lists every job newest first with links and verdicts only for finished jobs", () => {
    fc.assert(
      fc.property(summaries, (input) => {
        const view = historyView(input);
        const expected = [...input].sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));

        expect(view.map((item) => item.jobId)).toEqual(expected.map((s) => s.jobId));
        expected.forEach((s, i) => {
          const item = view[i];
          const finished = s.status === "finished";
          expect(item.package).toBe(s.package);
          expect(item.startedAt).toBe(s.startedAt);
          expect(item.progressHref).toBe(`#/progress/${encodeURIComponent(s.jobId)}`);
          expect(item.reportHref).toBe(finished ? `#/report/${encodeURIComponent(s.jobId)}` : null);
          expect(item.verdictText === null).toBe(!finished || s.verdict === null);
          if (finished && s.verdict !== null) expect(item.verdictText).toBe(VERDICT_TEXT[s.verdict]);
        });
      }),
      { numRuns: 100 },
    );
  });

  it("returns an empty list for no jobs", () => {
    expect(historyView([])).toEqual([]);
  });
});
