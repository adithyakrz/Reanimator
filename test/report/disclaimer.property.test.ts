import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  buildReport,
  buildStoppedReport,
  DISCLAIMER,
  toJson,
  toMarkdown,
  type EntryPointResult,
  type EquivalenceReport,
  type PropertyResult,
  type StepName,
  type Verdict,
} from "../../src/report/report.js";
import { reportView } from "../../src/web/view-models.js";

// Feature: reanimator, Property 13: Disclaimer is always present
// **Validates: Requirements 8.7, 8.10, 12.5**

const text = fc.string({ maxLength: 12 });
const base = {
  package: { name: "p", version: "1.0.0" },
  generatedAt: "2024-01-01T00:00:00.000Z",
  seed: 1,
  seedSource: "user" as const,
  casesPerProperty: 10,
};

function entryPoint(failing: boolean): EntryPointResult {
  return {
    casesRun: 10,
    mismatches: failing ? 1 : 0,
    timeouts: 0,
    result: failing ? "fail" : "pass",
    mismatchDetails: [],
    timeoutDetails: [],
  };
}

function property(name: string, failing: boolean): PropertyResult {
  return {
    name,
    functionName: name,
    casesRun: 10,
    mismatches: failing ? 1 : 0,
    timeouts: 0,
    result: failing ? "fail" : "pass",
    entryPoints: { cjs: entryPoint(failing), esm: entryPoint(false) },
  };
}

const warnings = fc.array(text, { maxLength: 3 });

const passReport = fc
  .tuple(fc.array(text, { minLength: 1, maxLength: 3 }), warnings)
  .map(([names, w]) =>
    buildReport({
      ...base,
      functionsTotal: names.length,
      functionsCompared: names.length,
      properties: names.map((n) => property(n, false)),
      excludedFunctions: [],
      warnings: w,
    }),
  );

const failReport = fc
  .tuple(fc.array(text, { minLength: 1, maxLength: 3 }), warnings)
  .map(([names, w]) =>
    buildReport({
      ...base,
      functionsTotal: names.length,
      functionsCompared: names.length,
      properties: names.map((n, i) => property(n, i === 0)),
      excludedFunctions: [],
      warnings: w,
    }),
  );

const inconclusiveReport = fc
  .tuple(fc.array(fc.record({ functionName: text, reason: text }), { maxLength: 3 }), warnings)
  .map(([excluded, w]) =>
    buildReport({
      ...base,
      functionsTotal: excluded.length,
      functionsCompared: 0,
      properties: [],
      excludedFunctions: excluded,
      warnings: w,
    }),
  );

const stoppedReport = fc
  .tuple(fc.constantFrom<StepName>("analyze", "test", "patch", "prove"), text, fc.nat(50), warnings)
  .map(([step, reason, total, w]) =>
    buildStoppedReport({ ...base, functionsTotal: total, step, reason, warnings: w }),
  );

function check(r: EquivalenceReport, verdict: Verdict): void {
  expect(r.verdict).toBe(verdict);
  expect(r.disclaimer).toBe(DISCLAIMER);
  expect((JSON.parse(toJson(r)) as { disclaimer: string }).disclaimer).toBe(DISCLAIMER);
  expect(toMarkdown(r)).toContain(DISCLAIMER);
  expect(reportView(r).disclaimer).toBe(DISCLAIMER);
}

describe("Property 13: Disclaimer is always present", () => {
  it("is present for pass reports", () => {
    fc.assert(fc.property(passReport, (r) => check(r, "pass")), { numRuns: 100 });
  });

  it("is present for fail reports", () => {
    fc.assert(fc.property(failReport, (r) => check(r, "fail")), { numRuns: 100 });
  });

  it("is present for inconclusive reports", () => {
    fc.assert(fc.property(inconclusiveReport, (r) => check(r, "inconclusive")), { numRuns: 100 });
  });

  it("is present for stopped reports", () => {
    fc.assert(fc.property(stoppedReport, (r) => check(r, "fail")), { numRuns: 100 });
  });
});
