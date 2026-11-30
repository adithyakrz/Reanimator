import { describe, expect, it } from "vitest";
import type { JobSummary } from "../../src/server/api-types.js";
import { fullTimestamp, gaugeColour, ledgerSummary, ledgerTotals, relativeTime, shelfGauges } from "../../src/web/view-models.js";

const START = "2024-03-10T12:00:00.000Z";
const at = (ms: number): number => Date.parse(START) + ms;
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

describe("relativeTime", () => {
  it.each([
    [0, "just now"],
    [9 * SECOND, "just now"],
    [10 * SECOND, "less than a minute ago"],
    [59 * SECOND, "less than a minute ago"],
    [MINUTE, "1 minute ago"],
    [3 * MINUTE + 30 * SECOND, "3 minutes ago"],
    [59 * MINUTE, "59 minutes ago"],
    [HOUR, "1 hour ago"],
    [23 * HOUR, "23 hours ago"],
    [DAY, "1 day ago"],
    [40 * DAY, "40 days ago"],
  ])("describes an age of %d ms as %s", (age, text) => {
    expect(relativeTime(START, at(age))).toBe(text);
  });

  it("clamps a start time in the future to just now", () => {
    expect(relativeTime(START, at(-5 * MINUTE))).toBe("just now");
  });

  it("does not invent a time for an unparsable timestamp", () => {
    expect(relativeTime("not a date", at(0))).toBe("at an unknown time");
  });
});

describe("fullTimestamp", () => {
  it("spells out the full UTC date and time", () => {
    expect(fullTimestamp(START)).toBe("2024-03-10 12:00:00 UTC");
  });
});

const job = (status: JobSummary["status"], verdict: JobSummary["verdict"], totals: JobSummary["totals"] = null): JobSummary => ({
  jobId: Math.random().toString(36),
  package: "p",
  status,
  verdict,
  startedAt: START,
  totals,
});
const totals = (cases: number, mismatches: number) => ({ functionsCompared: 1, functionsTotal: 1, cases, mismatches, timeouts: 0 });

describe("ledgerSummary", () => {
  it("counts verdicts and statuses and leaves out zero counts", () => {
    const t = ledgerTotals([job("finished", "pass"), job("finished", "pass"), job("finished", "fail"), job("running", null)]);
    expect(ledgerSummary(t)).toBe("4 jobs: 2 passed, 1 failed, 1 running.");
  });

  it("uses the singular for one job and one error", () => {
    expect(ledgerSummary(ledgerTotals([job("error", null)]))).toBe("1 job: 1 error.");
  });

  it("adds the compared cases and mismatches when finished jobs carry totals", () => {
    const t = ledgerTotals([job("finished", "pass", totals(600, 0)), job("finished", "fail", totals(400, 2))]);
    expect(ledgerSummary(t)).toBe("2 jobs: 1 passed, 1 failed. 1000 cases compared, 2 mismatches.");
  });
});

describe("shelfGauges", () => {
  it("uses the real job count as the max of every gauge", () => {
    const t = ledgerTotals([job("finished", "pass"), job("finished", "pass"), job("finished", "fail"), job("running", null)]);
    expect(shelfGauges(t)).toEqual([
      { label: "Passed", value: 2, max: 4, valueText: "2 of 4 jobs", counts: "good" },
      { label: "Failed", value: 1, max: 4, valueText: "1 of 4 jobs", counts: "bad" },
    ]);
    expect(shelfGauges(t).map((g) => gaugeColour(g.value, g.max, g.counts))).toEqual(["warn", "warn"]);
  });

  it("says job in the singular and shows no gauge without jobs", () => {
    expect(shelfGauges(ledgerTotals([job("finished", "pass")]))[0]!.valueText).toBe("1 of 1 job");
    expect(shelfGauges(ledgerTotals([]))).toEqual([]);
  });
});
