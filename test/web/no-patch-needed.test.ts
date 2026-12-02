import { describe, expect, it } from "vitest";
import { buildStoppedReport, toJson, type StepName, type StopCode } from "../../src/report/report.js";
import type { JobSummary } from "../../src/server/api-types.js";
import {
  displayVerdict,
  historyView,
  ledgerSummary,
  ledgerTotals,
  needsNoPatch,
  reportView,
  shelfJars,
  verdictBanner,
} from "../../src/web/view-models.js";

const stopped = (step: StepName, reason: string, code?: StopCode) =>
  buildStoppedReport({
    package: { name: "uuid", version: "9.0.1" },
    generatedAt: "2024-01-01T00:00:00.000Z",
    seed: 42,
    seedSource: "user",
    casesPerProperty: 100,
    functionsTotal: 8,
    step,
    reason,
    ...(code === undefined ? {} : { code }),
  });

const dual = stopped("patch", "The package already ships both import and require entry points; there is nothing to patch (already dual).", "already-dual");

const summary = (jobId: string, verdict: JobSummary["verdict"], stoppedAt: JobSummary["stoppedAt"] = null): JobSummary => ({
  jobId,
  package: jobId,
  status: "finished",
  verdict,
  startedAt: "2024-01-01T00:00:00.000Z",
  totals: null,
  stoppedAt,
});

describe("NO PATCH NEEDED display", () => {
  it("applies to already-dual and ESM-only stops, including old reports without a code", () => {
    expect(needsNoPatch(dual.stoppedAt)).toBe(true);
    expect(needsNoPatch({ step: "patch", reason: "r", code: "esm-only" })).toBe(true);
    expect(needsNoPatch({ step: "patch", reason: "nothing to patch (already dual)." })).toBe(true);
    for (const code of ["not-found", "no-testable-exports", "native-addon", "load-failed"] as const) {
      expect(needsNoPatch({ step: "analyze", reason: "r", code })).toBe(false);
    }
    expect(needsNoPatch(null)).toBe(false);
  });

  it("changes only what the Dashboard shows; the report keeps verdict fail", () => {
    expect(dual.verdict).toBe("fail");
    expect(JSON.parse(toJson(dual)).verdict).toBe("fail");
    expect(displayVerdict(dual)).toBe("no-patch");
    expect(reportView(dual)).toMatchObject({ verdictText: "NO PATCH NEEDED", verdictClass: "verdict-no-patch" });
    expect(verdictBanner(dual)).toMatchObject({ verdictText: "NO PATCH NEEDED", verdictClass: "verdict-no-patch" });
    const native = stopped("analyze", "native", "native-addon");
    expect(reportView(native).verdictText).toBe("FAIL");
    expect(verdictBanner(native).verdictText).toBe("FAIL");
  });

  it("labels the ledger row and jar, and counts the run apart from failures", () => {
    const dualStop = { step: "patch" as const, reason: "already dual", code: "already-dual" as const };
    const jobs = [summary("a", "fail", dualStop), summary("b", "fail"), summary("c", "pass")];
    const rows = Object.fromEntries(historyView(jobs).map((r) => [r.jobId, [r.verdictText, r.verdictClass]]));
    expect(rows).toEqual({ a: ["NO PATCH NEEDED", "verdict-no-patch"], b: ["FAIL", "verdict-fail"], c: ["PASS", "verdict-pass"] });
    const totals = ledgerTotals(jobs);
    expect(totals).toMatchObject({ passes: 1, failures: 1, noPatch: 1 });
    expect(ledgerSummary(totals)).toBe("3 jobs: 1 passed, 1 failed, 1 no patch needed.");
    const jar = shelfJars(jobs).jars.find((j) => j.jobId === "a")!;
    expect(jar).toMatchObject({ state: "dim", verdictText: "NO PATCH NEEDED" });
  });
});
