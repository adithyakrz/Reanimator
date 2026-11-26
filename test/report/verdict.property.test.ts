import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  buildReport,
  buildStoppedReport,
  computeVerdict,
  type EntryPointResult,
  type PropertyResult,
  type StepName,
} from "../../src/report/report.js";

// Feature: reanimator, Property 10: Verdict is pass only with compared functions and no failures
// **Validates: Requirements 8.2, 8.3, 8.5, 8.6, 8.12**

const count = fc.integer({ min: 0, max: 5 });

function ep(mismatches: number, timeouts: number): EntryPointResult {
  return {
    casesRun: 10,
    mismatches,
    timeouts,
    result: mismatches + timeouts > 0 ? "fail" : "pass",
    mismatchDetails: [],
    timeoutDetails: [],
  };
}

const entryPoint = fc.tuple(count, count).map(([m, t]) => ep(m, t));
const cleanEntryPoint = fc.constant(ep(0, 0));

function prop(name: string, cjs: EntryPointResult, esm: EntryPointResult): PropertyResult {
  return {
    name,
    functionName: name,
    casesRun: 10,
    mismatches: cjs.mismatches + esm.mismatches,
    timeouts: cjs.timeouts + esm.timeouts,
    result: cjs.result === "pass" && esm.result === "pass" ? "pass" : "fail",
    entryPoints: { cjs, esm },
  };
}

const properties = (epArb: fc.Arbitrary<EntryPointResult>) =>
  fc
    .array(fc.tuple(epArb, epArb), { maxLength: 6 })
    .map((pairs) => pairs.map(([c, e], i) => prop(`f${i}`, c, e)));

const stoppedAt = fc.constantFrom<StepName>("analyze", "test", "patch", "prove").map((step) => ({
  step,
  reason: "x",
}));

const baseInput = {
  package: { name: "p", version: "1.0.0" },
  generatedAt: "2024-01-01T00:00:00.000Z",
  seed: 1,
  seedSource: "user" as const,
  casesPerProperty: 10,
};

describe("Property 10: verdict rule", () => {
  it("is pass only with zero failures in both entry points and functionsCompared >= 1", () => {
    fc.assert(
      fc.property(properties(cleanEntryPoint), fc.integer({ min: 1, max: 10 }), (props, n) => {
        expect(computeVerdict({ stoppedAt: null, properties: props, functionsCompared: n })).toBe("pass");
      }),
      { numRuns: 100 },
    );
  });

  it("is fail on any mismatch or timeout in either entry point", () => {
    fc.assert(
      fc.property(
        properties(cleanEntryPoint),
        properties(cleanEntryPoint),
        fc.constantFrom("cjs", "esm"),
        fc.constantFrom("mismatch", "timeout"),
        fc.integer({ min: 1, max: 5 }),
        fc.nat(10),
        (before, after, side, kind, k, n) => {
          const bad = side === "cjs"
            ? prop("bad", kind === "mismatch" ? ep(k, 0) : ep(0, k), ep(0, 0))
            : prop("bad", ep(0, 0), kind === "mismatch" ? ep(k, 0) : ep(0, k));
          expect(
            computeVerdict({ stoppedAt: null, properties: [...before, bad, ...after], functionsCompared: n }),
          ).toBe("fail");
        },
      ),
      { numRuns: 100 },
    );
  });

  it("is fail whenever stoppedAt is non-null, regardless of other content", () => {
    fc.assert(
      fc.property(stoppedAt, properties(entryPoint), fc.nat(10), (s, props, n) => {
        expect(computeVerdict({ stoppedAt: s, properties: props, functionsCompared: n })).toBe("fail");
      }),
      { numRuns: 100 },
    );
  });

  it("is inconclusive when functionsCompared is 0 with no failures and not stopped", () => {
    fc.assert(
      fc.property(properties(cleanEntryPoint), (props) => {
        expect(computeVerdict({ stoppedAt: null, properties: props, functionsCompared: 0 })).toBe("inconclusive");
      }),
      { numRuns: 100 },
    );
  });

  it("matches the iff specification for arbitrary content", () => {
    fc.assert(
      fc.property(fc.option(stoppedAt, { nil: null }), properties(entryPoint), fc.nat(10), (s, props, n) => {
        const failing = props.some((p) =>
          [p.entryPoints.cjs, p.entryPoints.esm].some((e) => e.mismatches > 0 || e.timeouts > 0),
        );
        const expected = s !== null || failing ? "fail" : n === 0 ? "inconclusive" : "pass";
        const v = computeVerdict({ stoppedAt: s, properties: props, functionsCompared: n });
        expect(v).toBe(expected);
        if (v === "pass") expect(n).toBeGreaterThanOrEqual(1);
      }),
      { numRuns: 100 },
    );
  });

  it("buildReport: excluded functions are not compared, and all-excluded is inconclusive", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 6 }), fc.integer({ min: 0, max: 6 }), (compared, excluded) => {
        const props = Array.from({ length: compared }, (_, i) => prop(`f${i}`, ep(0, 0), ep(0, 0)));
        const flaky = Array.from({ length: excluded }, (_, i) => ({ functionName: `x${i}`, reason: "flaky" }));
        const r = buildReport({
          ...baseInput,
          functionsTotal: compared + excluded,
          functionsCompared: compared,
          properties: props,
          excludedFunctions: flaky,
        });
        expect(r.functionsCompared).toBe(r.functionsTotal - r.excludedFunctions.length);
        expect(r.functionsCompared).toBe(r.properties.length);
        expect(r.verdict).toBe("pass");

        const none = buildReport({
          ...baseInput,
          functionsTotal: excluded,
          functionsCompared: 0,
          properties: [],
          excludedFunctions: flaky,
        });
        expect(none.verdict).toBe("inconclusive");
      }),
      { numRuns: 100 },
    );
  });

  it("buildStoppedReport always yields fail", () => {
    fc.assert(
      fc.property(fc.constantFrom<StepName>("analyze", "test", "patch", "prove"), fc.nat(10), (step, total) => {
        const r = buildStoppedReport({ ...baseInput, step, reason: "boom", functionsTotal: total });
        expect(r.verdict).toBe("fail");
        expect(computeVerdict(r)).toBe("fail");
      }),
      { numRuns: 100 },
    );
  });
});
