import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { EntryPointResult, EquivalenceReport, PropertyResult } from "../../src/report/report.js";
import { DISCLAIMER } from "../../src/report/report.js";
import { anatomyFrom, reportView, type SpecSummary } from "../../src/web/view-models.js";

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

const propertyFor = (functionName: string): fc.Arbitrary<PropertyResult> =>
  fc.record({
    name: fc.string({ minLength: 1, maxLength: 12 }),
    functionName: fc.constant(functionName),
    casesRun: count,
    mismatches: count,
    timeouts: count,
    result: outcome,
    entryPoints: fc.record({ cjs: entryPoint, esm: entryPoint }),
  });

interface Scenario {
  report: EquivalenceReport;
  comparedNames: string[];
  excludedNames: string[];
  specNames: string[];
}

const scenario: fc.Arbitrary<Scenario> = fc
  .record({
    names: fc.uniqueArray(fc.string({ minLength: 1, maxLength: 10 }), { minLength: 0, maxLength: 12 }),
    comparedCount: fc.nat({ max: 12 }),
    excludedCount: fc.nat({ max: 12 }),
    slack: fc.nat({ max: 5 }),
    repeats: fc.array(fc.nat({ max: 3 }), { maxLength: 12 }),
  })
  .chain(({ names, comparedCount, excludedCount, slack, repeats }) => {
    const compared = names.slice(0, comparedCount);
    const excluded = names.slice(compared.length, compared.length + excludedCount);
    const specNames = names;
    const occurrences = compared.flatMap((name, i) => Array.from({ length: 1 + (repeats[i] ?? 0) }, () => name));
    return fc
      .tuple(...occurrences.map(propertyFor))
      .chain((properties) =>
        fc.record({
          verdict: fc.constantFrom<EquivalenceReport["verdict"]>("pass", "fail", "inconclusive"),
          reasons: fc.array(fc.string({ minLength: 1, maxLength: 10 }), {
            minLength: excluded.length,
            maxLength: excluded.length,
          }),
          properties: fc.constant(properties),
        }),
      )
      .map(({ verdict, reasons, properties }) => ({
        comparedNames: compared,
        excludedNames: excluded,
        specNames,
        report: {
          schemaVersion: 1,
          package: { name: "pkg", version: "1.0.0" },
          generatedAt: "2024-01-01T00:00:00.000Z",
          seed: 1,
          seedSource: "user",
          casesPerProperty: 10,
          verdict,
          stoppedAt: null,
          functionsTotal: names.length + slack,
          functionsCompared: compared.length,
          properties,
          excludedFunctions: excluded.map((functionName, i) => ({ functionName, reason: reasons[i] ?? "r" })),
          excludedNote: "",
          warnings: [],
          disclaimer: DISCLAIMER,
        } as EquivalenceReport,
      }));
  });

const specOf = (names: string[]): SpecSummary => ({
  functions: names.map((name, i) => ({ name, parameterCount: i })),
});

// Feature: reanimator, Property 52: The function anatomy accounts for every function in the report
// **Validates: Requirements 15.19, 15.32**
describe("Property 52: The function anatomy accounts for every function in the report", () => {
  it("without a spec, compared, excluded, and unnamed unprobed parts add up to functionsTotal", () => {
    fc.assert(
      fc.property(scenario, ({ report, comparedNames, excludedNames }) => {
        const anatomy = anatomyFrom(report);
        const parts = (state: string) => anatomy.parts.filter((p) => p.state === state);
        expect(parts("compared").map((p) => p.name)).toEqual(comparedNames);
        expect(parts("excluded").map((p) => ({ name: p.name, reason: p.reason }))).toEqual(
          report.excludedFunctions.map((e) => ({ name: e.functionName, reason: e.reason })),
        );
        expect(anatomy.total).toBe(report.functionsTotal);
        expect(anatomy.compared).toBe(comparedNames.length);
        expect(anatomy.excluded).toBe(excludedNames.length);
        expect(anatomy.unprobed).toBe(report.functionsTotal - comparedNames.length - excludedNames.length);
        expect(anatomy.compared + anatomy.excluded + anatomy.unprobed).toBe(anatomy.total);
        expect(anatomy.parts).toHaveLength(anatomy.total);
        expect(anatomy.coverage).toBe(reportView(report).coverage);
      }),
      { numRuns: 100 },
    );
  });

  it("with a spec, every spec function appears exactly once with a name and one state", () => {
    fc.assert(
      fc.property(scenario, ({ report, comparedNames, excludedNames, specNames }) => {
        const total = specNames.length;
        const consistent = { ...report, functionsTotal: total };
        const anatomy = anatomyFrom(consistent, specOf(specNames));
        expect(anatomy.parts.map((p) => p.name).sort()).toEqual([...specNames].sort());
        expect(anatomy.parts.every((p) => p.name !== "")).toBe(true);
        expect(anatomy.parts.filter((p) => p.state === "compared").map((p) => p.name)).toEqual(comparedNames);
        expect(anatomy.parts.filter((p) => p.state === "excluded").map((p) => p.name)).toEqual(excludedNames);
        expect(anatomy.total).toBe(total);
        expect(anatomy.compared + anatomy.excluded + anatomy.unprobed).toBe(anatomy.total);
        expect(anatomy.coverage).toBe(reportView(consistent).coverage);
      }),
      { numRuns: 100 },
    );
  });

  it("returns no parts and a total of 0 for a null report without a spec", () => {
    fc.assert(
      fc.property(fc.constant(null), (nothing) => {
        const anatomy = anatomyFrom(nothing);
        expect(anatomy.parts).toEqual([]);
        expect(anatomy.total).toBe(0);
      }),
      { numRuns: 100 },
    );
  });
});
