import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type {
  EntryPointName,
  MismatchRecord,
  PropertyResult,
  TimeoutRecord,
} from "../../src/report/report.js";
import type { CallOutcome } from "../../src/sandbox/sandbox.js";
import type { Wire } from "../../src/wire/codec.js";
import {
  DETAIL_CAP,
  SHORTENED_MARKER,
  formatOutcome,
  formatWire,
  propertyDetails,
} from "../../src/web/view-models.js";

const FULL = Number.MAX_SAFE_INTEGER;
const markup = fc.constantFrom("<b>", "&amp;", "</script>", "a", "é", "\n", '"');
const text = fc.array(markup, { maxLength: 6 }).map((parts) => parts.join(""));

const taggedWire: fc.Arbitrary<Wire> = fc.oneof(
  fc.constant<Wire>({ $t: "undefined" }),
  fc.constant<Wire>({ $t: "nan" }),
  fc.constantFrom<Wire>({ $t: "inf", s: 1 }, { $t: "inf", s: -1 }),
  fc.constant<Wire>({ $t: "negzero" }),
  fc.bigInt().map((n): Wire => ({ $t: "bigint", v: n.toString() })),
  fc.constantFrom("function", "symbol", "cycle", "Date").map((type): Wire => ({ $t: "unserializable", type })),
  fc.nat().map((bytes): Wire => ({ $t: "oversize", bytes })),
  text.map((tag): Wire => ({ $t: `x${tag}` })),
);

const wire: fc.Arbitrary<Wire> = fc.letrec<{ value: Wire }>((tie) => ({
  value: fc.oneof(
    { depthSize: "small", maxDepth: 3 },
    fc.constant(null),
    fc.boolean(),
    fc.integer(),
    text,
    taggedWire,
    fc.array(tie("value"), { maxLength: 4 }),
    fc.dictionary(text, tie("value"), { maxKeys: 4 }),
    fc.dictionary(text, tie("value"), { maxKeys: 3 }).map((v): Wire => ({ $t: "obj", v })),
  ),
})).value;

const callOutcome: fc.Arbitrary<CallOutcome> = fc.oneof(
  wire.map((value): CallOutcome => ({ kind: "return", value })),
  fc.record({ kind: fc.constant("throw" as const), name: text, message: text }),
  fc.record({ kind: fc.constant("timeout" as const), reason: fc.constantFrom("per-call" as const, "overall" as const) }),
  fc.record({
    kind: fc.constant("crash" as const),
    exitCode: fc.option(fc.integer(), { nil: null }),
    signal: fc.option(text, { nil: null }),
  }),
  fc.record({ kind: fc.constant("load-error" as const), message: text }),
);

const maxLength = fc.integer({ min: 0, max: 40 });

function expectBounded(shown: string, full: string, limit: number): void {
  const expected = full.length <= limit ? full : full.slice(0, limit) + SHORTENED_MARKER;
  expect(shown).toBe(expected);
}

// Feature: reanimator, Property 36: Values are shown as bounded text
describe("Property 36: Values are shown as bounded text", () => {
  // **Validates: Requirements 14.13, 14.14**
  it("formatWire returns the full text or its first L characters plus the marker", () => {
    fc.assert(
      fc.property(wire, maxLength, (value, limit) => {
        const shown = formatWire(value, limit);
        expect(formatWire(value, limit)).toBe(shown);
        expectBounded(shown, formatWire(value, FULL), limit);
      }),
      { numRuns: 200 },
    );
  });

  // **Validates: Requirements 14.13, 14.14**
  it("formatOutcome returns the full text or its first L characters plus the marker", () => {
    fc.assert(
      fc.property(callOutcome, maxLength, (outcome, limit) => {
        const shown = formatOutcome(outcome, limit);
        expect(formatOutcome(outcome, limit)).toBe(shown);
        expectBounded(shown, formatOutcome(outcome, FULL), limit);
      }),
      { numRuns: 200 },
    );
  });

  // **Validates: Requirements 14.13, 14.14**
  it("writes the tagged forms as readable text and keeps markup unchanged", () => {
    expect(formatWire({ $t: "undefined" })).toBe("undefined");
    expect(formatWire({ $t: "nan" })).toBe("NaN");
    expect(formatWire({ $t: "inf", s: -1 })).toBe("-Infinity");
    expect(formatWire({ $t: "negzero" })).toBe("-0");
    expect(formatWire({ $t: "bigint", v: "123" })).toBe("123n");
    expect(formatWire({ $t: "unserializable", type: "function" })).toBe("[unserializable function]");
    expect(formatWire({ $t: "oversize", bytes: 70000 })).toBe("[oversize value, 70000 bytes]");
    expect(formatWire({ $t: "zzz" })).toBe("[unknown value]");
    expect(formatWire({ $t: "obj", v: { $t: 1 } })).toBe('{"$t": 1}');
    expect(formatWire("<b>&")).toBe('"<b>&"');
  });
});

const caseIndexes = fc.uniqueArray(fc.nat({ max: 60 }), { maxLength: 25 });

function mismatchRecords(entryPoint: EntryPointName): fc.Arbitrary<MismatchRecord[]> {
  return caseIndexes.chain((indexes) =>
    fc.tuple(...indexes.map((caseIndex) => fc.array(wire, { maxLength: 2 }).map((input): MismatchRecord => ({
      functionName: "f",
      caseIndex,
      entryPoint,
      input,
      originalResult: { kind: "return", value: null },
      patchedResult: { kind: "throw", name: "Error", message: "boom" },
    })))),
  );
}

function timeoutRecords(entryPoint: EntryPointName): fc.Arbitrary<TimeoutRecord[]> {
  return caseIndexes.chain((indexes) =>
    fc.tuple(...indexes.map((caseIndex) => fc.record({
      functionName: fc.constant("f"),
      caseIndex: fc.constant(caseIndex),
      entryPoint: fc.constant(entryPoint),
      reason: fc.constantFrom("per-call" as const, "overall" as const),
      side: fc.constantFrom("original" as const, "patched" as const),
    }))),
  );
}

const withTotals = (recorded: number) => fc.nat({ max: 30 }).map((extra) => recorded + extra);

const detailProperty: fc.Arbitrary<PropertyResult> = fc
  .record({
    cjsM: mismatchRecords("cjs"),
    esmM: mismatchRecords("esm"),
    cjsT: timeoutRecords("cjs"),
    esmT: timeoutRecords("esm"),
  })
  .chain(({ cjsM, esmM, cjsT, esmT }) =>
    fc.record({
      mismatches: fc.oneof(fc.constant(0), withTotals(cjsM.length + esmM.length)).map((n) => (cjsM.length + esmM.length > 0 ? Math.max(n, cjsM.length + esmM.length) : n)),
      timeouts: fc.oneof(fc.constant(0), withTotals(cjsT.length + esmT.length)).map((n) => (cjsT.length + esmT.length > 0 ? Math.max(n, cjsT.length + esmT.length) : n)),
    }).map(({ mismatches, timeouts }): PropertyResult => ({
      name: "f",
      functionName: "f",
      casesRun: 100,
      mismatches,
      timeouts,
      result: mismatches + timeouts > 0 ? "fail" : "pass",
      entryPoints: {
        cjs: { casesRun: 100, mismatches: cjsM.length, timeouts: cjsT.length, result: "fail", mismatchDetails: cjsM, timeoutDetails: cjsT },
        esm: { casesRun: 100, mismatches: esmM.length, timeouts: esmT.length, result: "fail", mismatchDetails: esmM, timeoutDetails: esmT },
      },
    })),
  );

type Keyed = { caseIndex: number; entryPoint: EntryPointName };
const rank = { cjs: 0, esm: 1 } as const;
const label = { cjs: "CJS", esm: "ESM" } as const;

function expectedKeys(records: Keyed[], cap: number): string[] {
  return [...records]
    .sort((a, b) => a.caseIndex - b.caseIndex || rank[a.entryPoint] - rank[b.entryPoint])
    .slice(0, cap)
    .map((r) => `${r.caseIndex}:${label[r.entryPoint]}`);
}

// Feature: reanimator, Property 35: Mismatch and timeout details are capped and complete
describe("Property 35: Mismatch and timeout details are capped and complete", () => {
  // **Validates: Requirements 14.9, 14.10, 14.11, 14.12**
  it("caps, orders, and counts the not-shown details", () => {
    fc.assert(
      fc.property(detailProperty, fc.integer({ min: 0, max: 30 }), (property, cap) => {
        const view = propertyDetails(property, cap);
        if (property.mismatches === 0 && property.timeouts === 0) {
          expect(view).toBeNull();
          return;
        }
        const { cjs, esm } = property.entryPoints;
        const mismatches = [...cjs.mismatchDetails, ...esm.mismatchDetails];
        const timeouts = [...cjs.timeoutDetails, ...esm.timeoutDetails];
        expect(view).not.toBeNull();
        expect(view!.mismatchCount).toBe(property.mismatches);
        expect(view!.timeoutCount).toBe(property.timeouts);
        expect(view!.mismatches).toHaveLength(Math.min(cap, mismatches.length));
        expect(view!.timeouts).toHaveLength(Math.min(cap, timeouts.length));
        expect(view!.mismatchesNotShown).toBe(property.mismatches - view!.mismatches.length);
        expect(view!.timeoutsNotShown).toBe(property.timeouts - view!.timeouts.length);
        expect(view!.mismatches.map((m) => `${m.caseIndex}:${m.entryPoint}`)).toEqual(expectedKeys(mismatches, cap));
        expect(view!.timeouts.map((t) => `${t.caseIndex}:${t.entryPoint}`)).toEqual(expectedKeys(timeouts, cap));
      }),
      { numRuns: 150 },
    );
  });

  // **Validates: Requirements 14.9, 14.10, 14.11, 14.12**
  it("carries the formatted input and results and the timeout side and reason", () => {
    fc.assert(
      fc.property(detailProperty, (property) => {
        const view = propertyDetails(property);
        if (view === null) return;
        const all = [...property.entryPoints.cjs.mismatchDetails, ...property.entryPoints.esm.mismatchDetails];
        for (const shown of view.mismatches) {
          const record = all.find((r) => r.caseIndex === shown.caseIndex && label[r.entryPoint] === shown.entryPoint)!;
          expect(shown.functionName).toBe(record.functionName);
          expect(shown.input).toBe(record.input.map((arg) => formatWire(arg)).join(", "));
          expect(shown.originalResult).toBe(formatOutcome(record.originalResult));
          expect(shown.patchedResult).toBe(formatOutcome(record.patchedResult));
        }
        const timeoutRecords = [...property.entryPoints.cjs.timeoutDetails, ...property.entryPoints.esm.timeoutDetails];
        for (const shown of view.timeouts) {
          const record = timeoutRecords.find((r) => r.caseIndex === shown.caseIndex && label[r.entryPoint] === shown.entryPoint)!;
          expect(shown.reason).toBe(record.reason);
          expect(shown.side).toBe(record.side === "original" ? "Original version" : "Patched version");
        }
        expect(view.mismatches.length).toBeLessThanOrEqual(DETAIL_CAP);
        expect(view.timeouts.length).toBeLessThanOrEqual(DETAIL_CAP);
      }),
      { numRuns: 100 },
    );
  });
});
