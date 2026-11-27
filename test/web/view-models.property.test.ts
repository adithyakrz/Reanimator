import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { EntryPointResult, EquivalenceReport, PropertyResult, Verdict } from "../../src/report/report.js";
import { DISCLAIMER } from "../../src/report/report.js";
import type { ScanEntry, ScanReason, ScanResult } from "../../src/scanner/scanner.js";
import { reportView, tombstonesFrom } from "../../src/web/view-models.js";

const text = fc.string({ minLength: 1, maxLength: 12 });
const count = fc.nat({ max: 500 });
const outcome = fc.constantFrom<"pass" | "fail">("pass", "fail");

const scanEntry: fc.Arbitrary<ScanEntry> = fc.record({
  name: text,
  resolvedVersion: fc.option(text, { nil: null }),
  lastPublish: fc.option(text, { nil: null }),
  status: fc.constantFrom<ScanEntry["status"]>("ok", "deprecated", "stale", "unknown"),
  reasons: fc.subarray<ScanReason>(["deprecated", "stale"]),
});

const scanResult: fc.Arbitrary<ScanResult> = fc
  .array(scanEntry, { maxLength: 15 })
  .map((dependencies) => ({ dependencies }) as unknown as ScanResult);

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

// Feature: reanimator, Property 33: Graveyard and report view models show all required data
// **Validates: Requirements 11.1, 11.2, 12.1, 12.2, 12.3, 12.4, 12.7, 12.8**
describe("Property 33: Graveyard and report view models show all required data", () => {
  it("tombstonesFrom returns one tombstone per flagged package with its details", () => {
    fc.assert(
      fc.property(scanResult, (scan) => {
        const flagged = scan.dependencies.filter((e) => e.status === "deprecated" || e.status === "stale");
        const tombstones = tombstonesFrom(scan);
        expect(tombstones).toHaveLength(flagged.length);
        flagged.forEach((entry, i) => {
          expect(tombstones[i]).toEqual({
            name: entry.name,
            version: entry.resolvedVersion ?? "unknown",
            lastPublish: entry.lastPublish ?? "unknown",
            reasons: entry.reasons,
          });
        });
      }),
      { numRuns: 100 },
    );
  });

  it("reportView maps verdict to text and colour class", () => {
    const expected = {
      pass: { text: "PASS", cls: "verdict-pass" },
      fail: { text: "FAIL", cls: "verdict-fail" },
      inconclusive: { text: "INCONCLUSIVE", cls: "verdict-inconclusive" },
    } as const;
    fc.assert(
      fc.property(report, (r) => {
        const view = reportView(r);
        expect(view.verdictText).toBe(expected[r.verdict].text);
        expect(view.verdictClass).toBe(expected[r.verdict].cls);
      }),
      { numRuns: 100 },
    );
  });

  it("reportView shows coverage, property rows and excluded functions", () => {
    fc.assert(
      fc.property(report, (r) => {
        const view = reportView(r);
        expect(view.coverage).toBe(`Functions compared: ${r.functionsCompared} of ${r.functionsTotal}`);
        expect(view.rows).toEqual(
          r.properties.map((p) => ({
            property: p.name,
            cases: p.casesRun,
            mismatches: p.mismatches,
            timeouts: p.timeouts,
            cjs: p.entryPoints.cjs.result,
            esm: p.entryPoints.esm.result,
          })),
        );
        expect(view.excluded).toEqual(
          r.excludedFunctions.map((e) => ({ functionName: e.functionName, reason: e.reason })),
        );
      }),
      { numRuns: 100 },
    );
  });
});
