import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  DISCLAIMER,
  fromJson,
  toJson,
  type CallOutcomeJson,
  type EntryPointName,
  type EntryPointResult,
  type EquivalenceReport,
  type MismatchRecord,
  type PropertyResult,
  type TimeoutRecord,
} from "../../src/report/report.js";
import type { Wire } from "../../src/wire/codec.js";

// Feature: reanimator, Property 12: Equivalence report JSON round-trip
// **Validates: Requirements 8.9**

const text = fc.string({ maxLength: 12 });
const count = fc.integer({ min: 0, max: 1000 });
const entryPointName = fc.constantFrom<EntryPointName>("cjs", "esm");
const resultArb = fc.constantFrom<"pass" | "fail">("pass", "fail");

// JSON-native finite numbers (-0 does not survive JSON, and the Wire form never holds it).
const finite = fc.double({ noNaN: true, noDefaultInfinity: true }).map((n) => (Object.is(n, -0) ? 0 : n));
const key = text.filter((k) => k !== "__proto__");

const wire: fc.Arbitrary<Wire> = fc.letrec<{ w: Wire }>((tie) => ({
  w: fc.oneof(
    { depthSize: "small", maxDepth: 3 },
    fc.constant(null),
    fc.boolean(),
    finite,
    text,
    fc.array(tie("w"), { maxLength: 3 }),
    // fc.dictionary may build null-prototype objects, so rebuild them as plain objects.
    fc.dictionary(key, tie("w"), { maxKeys: 3 }).map((d): Wire => ({ ...d })),
  ),
})).w;

const outcome: fc.Arbitrary<CallOutcomeJson> = fc.oneof(
  wire.map((value): CallOutcomeJson => ({ kind: "return", value })),
  fc.record({ kind: fc.constant("throw" as const), name: text, message: text }),
  fc.record({ kind: fc.constant("timeout" as const), reason: fc.constantFrom("per-call" as const, "overall" as const) }),
  fc.record({
    kind: fc.constant("crash" as const),
    exitCode: fc.option(fc.integer({ min: -255, max: 255 }), { nil: null }),
    signal: fc.option(text, { nil: null }),
  }),
  fc.record({ kind: fc.constant("load-error" as const), message: text }),
);

const mismatch: fc.Arbitrary<MismatchRecord> = fc.record({
  functionName: text,
  caseIndex: count,
  entryPoint: entryPointName,
  input: fc.array(wire, { maxLength: 3 }),
  originalResult: outcome,
  patchedResult: outcome,
});

const timeout: fc.Arbitrary<TimeoutRecord> = fc.record({
  functionName: text,
  caseIndex: count,
  entryPoint: entryPointName,
  reason: fc.constantFrom("per-call" as const, "overall" as const),
  side: fc.constantFrom("original" as const, "patched" as const),
});

const entryPointResult: fc.Arbitrary<EntryPointResult> = fc.record({
  casesRun: count,
  mismatches: count,
  timeouts: count,
  result: resultArb,
  mismatchDetails: fc.array(mismatch, { maxLength: 2 }),
  timeoutDetails: fc.array(timeout, { maxLength: 2 }),
});

const propertyResult: fc.Arbitrary<PropertyResult> = fc.record({
  name: text,
  functionName: text,
  casesRun: count,
  mismatches: count,
  timeouts: count,
  result: resultArb,
  entryPoints: fc.record({ cjs: entryPointResult, esm: entryPointResult }),
});

const report: fc.Arbitrary<EquivalenceReport> = fc.record({
  schemaVersion: fc.constant(1 as const),
  package: fc.record({ name: text, version: text }),
  generatedAt: fc.date({ noInvalidDate: true }).map((d) => d.toISOString()),
  seed: fc.integer(),
  seedSource: fc.constantFrom("user" as const, "generated" as const),
  casesPerProperty: count,
  verdict: fc.constantFrom("pass" as const, "fail" as const, "inconclusive" as const),
  stoppedAt: fc.oneof(
    fc.constant(null),
    fc.record({
      step: fc.constantFrom("analyze" as const, "test" as const, "patch" as const, "prove" as const),
      reason: text,
    }),
  ),
  functionsTotal: count,
  functionsCompared: count,
  properties: fc.array(propertyResult, { maxLength: 3 }),
  excludedFunctions: fc.array(fc.record({ functionName: text, reason: text }), { maxLength: 3 }),
  excludedNote: text,
  warnings: fc.array(text, { maxLength: 3 }),
  disclaimer: fc.constant(DISCLAIMER),
});

describe("Property 12: Equivalence report JSON round-trip", () => {
  it("fromJson(toJson(report)) deep-equals the original report", () => {
    fc.assert(
      fc.property(report, (r) => {
        expect(fromJson(toJson(r))).toEqual(r);
      }),
      { numRuns: 100 },
    );
  });

  it("rejects text that is not a report", () => {
    expect(() => fromJson("[]")).toThrow();
    expect(() => fromJson("{}")).toThrow();
  });
});
