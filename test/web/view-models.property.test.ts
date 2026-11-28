import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { EntryPointResult, EquivalenceReport, PropertyResult, Verdict } from "../../src/report/report.js";
import { DISCLAIMER } from "../../src/report/report.js";
import type { ScanEntry, ScanReason, ScanResult } from "../../src/scanner/scanner.js";
import { parsePackageSpec } from "../../src/package/package-source.js";
import { parseJobRequest } from "../../src/server/server.js";
import { reportView, tombstonesFrom, validateResurrectForm } from "../../src/web/view-models.js";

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

const padding = fc.constantFrom("", " ", "\t", "  ", "\n");
const nameLike = fc.stringMatching(/^(@[a-z0-9][a-z0-9._-]{0,5}\/)?[a-zA-Z0-9][a-zA-Z0-9._-]{0,8}$/);
const versionLike = fc.stringMatching(/^[a-zA-Z0-9._+^~<>=*|\- !@/:]{0,8}$/);
const specText = fc.oneof(
  fc.string({ maxLength: 20 }),
  nameLike,
  fc.tuple(nameLike, versionLike).map(([n, v]) => `${n}@${v}`),
  fc.constantFrom("left-pad@1.3.0", "@scope/pkg@^2.0.0", "github:user/repo", "https://x.y/z.tgz", "./local", "a@b@c", "@a", "UPPER"),
);
const intText = fc.oneof(
  fc.integer().map(String),
  fc.constantFrom("0", "-0", "1", "-1", "007", "+5", "1.5", "1e3", "abc", "9007199254740991", "9007199254740992", "-9007199254740991", "-9007199254740992"),
  fc.string({ maxLength: 6 }),
  fc.stringMatching(/^-?\d{1,18}$/),
);
const optionalText = fc.oneof(padding, intText);

function isSafeIntegerText(text: string, pattern: RegExp, min: number): boolean {
  const trimmed = text.trim();
  if (!pattern.test(trimmed)) return false;
  const value = Number(trimmed);
  return Number.isSafeInteger(value) && value >= min;
}

function throws(fn: () => unknown): boolean {
  try {
    fn();
    return false;
  } catch {
    return true;
  }
}

// Feature: reanimator, Property 34: Resurrect form validation agrees with the server rules
// **Validates: Requirements 14.2, 14.3, 14.4, 14.5, 14.6, 14.7**
describe("Property 34: Resurrect form validation agrees with the server rules", () => {
  it("accepts exactly what parsePackageSpec and parseJobRequest accept", () => {
    fc.assert(
      fc.property(
        fc.tuple(padding, specText, padding),
        fc.tuple(padding, optionalText, padding),
        fc.tuple(padding, optionalText, padding),
        (specParts, seedParts, runsParts) => {
          const fields = {
            packageSpec: specParts.join(""),
            seed: seedParts.join(""),
            runs: runsParts.join(""),
          };
          const specOk = !throws(() => parsePackageSpec(fields.packageSpec));
          const seedOk = fields.seed.trim() === "" || isSafeIntegerText(fields.seed, /^-?\d+$/, Number.MIN_SAFE_INTEGER);
          const runsOk = fields.runs.trim() === "" || isSafeIntegerText(fields.runs, /^\d+$/, 1);

          const result = validateResurrectForm(fields);
          expect(result.ok).toBe(specOk && seedOk && runsOk);

          if (result.ok) {
            const { request } = result;
            expect(request.package).toBe(fields.packageSpec.trim());
            expect("seed" in request).toBe(fields.seed.trim() !== "");
            expect("runs" in request).toBe(fields.runs.trim() !== "");
            if ("seed" in request) expect(request.seed).toBe(Number(fields.seed.trim()));
            if ("runs" in request) expect(request.runs).toBe(Number(fields.runs.trim()));
            const body = JSON.parse(JSON.stringify(request)) as Record<string, unknown>;
            expect(() => parseJobRequest(body)).not.toThrow();
          } else {
            const { errors } = result;
            expect(Boolean(errors.packageSpec)).toBe(!specOk);
            expect(Boolean(errors.seed)).toBe(!seedOk);
            expect(Boolean(errors.runs)).toBe(!runsOk);
            if (!specOk && fields.packageSpec.trim() !== "") expect(errors.packageSpec).toMatch(/only npm/i);
          }
        },
      ),
      { numRuns: 500 },
    );
  });
});
