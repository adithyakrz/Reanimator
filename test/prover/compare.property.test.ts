import { isDeepStrictEqual } from "node:util";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { compareOutcomes } from "../../src/prover/compare.js";
import type { CallOutcome } from "../../src/sandbox/sandbox.js";
import { decode, encode } from "../../src/wire/codec.js";

const leaf = fc.oneof(
  fc.constant(undefined),
  fc.constant(null),
  fc.constant(NaN),
  fc.constant(-0),
  fc.constant(0),
  fc.boolean(),
  fc.integer(),
  fc.string(),
  fc.bigInt(),
);
const value = fc.letrec((tie) => ({
  v: fc.oneof({ depthSize: "small" }, leaf, tie("arr"), tie("obj")),
  arr: fc.array(tie("v"), { maxLength: 3 }),
  obj: fc.dictionary(fc.string({ maxLength: 3 }).filter((k) => k !== "$t" && k !== "__proto__"), tie("v"), { maxKeys: 3 }),
})).v as fc.Arbitrary<unknown>;

const ret = (v: unknown): CallOutcome => ({ kind: "return", value: encode(v) });
const name = fc.constantFrom("Error", "TypeError", "RangeError");
const text = fc.string({ maxLength: 5 });

const outcome: fc.Arbitrary<CallOutcome> = fc.oneof(
  value.map(ret),
  fc.tuple(name, text).map(([n, m]): CallOutcome => ({ kind: "throw", name: n, message: m })),
  fc.constant<CallOutcome>({ kind: "crash", exitCode: 1, signal: null }),
  text.map((message): CallOutcome => ({ kind: "load-error", message })),
);

describe("compareOutcomes properties", () => {
  // Feature: reanimator, Property 6: Outcome comparison semantics
  // **Validates: Requirements 6.6, 6.7, 6.8**
  it("returns are equal iff decoded values are deeply strictly equal", () => {
    fc.assert(
      fc.property(value, value, (a, b) => {
        const oa = ret(a);
        const ob = ret(b);
        const expected = isDeepStrictEqual(decode((oa as any).value), decode((ob as any).value));
        const got = compareOutcomes(oa, ob);
        expect(got.equal).toBe(expected);
        if (!got.equal) expect(got.mismatchKind).toBe("value");
        expect(compareOutcomes(oa, oa)).toEqual({ equal: true });
      }),
      { numRuns: 100 },
    );
  });

  // Feature: reanimator, Property 6: Outcome comparison semantics
  it("distinguishes undefined, NaN, -0 and bigint edge values", () => {
    const edges = [undefined, NaN, -0, 0, 0n, 1n, null];
    for (const a of edges) {
      for (const b of edges) {
        expect(compareOutcomes(ret({ x: [a] }), ret({ x: [b] })).equal).toBe(Object.is(a, b));
      }
    }
  });

  // Feature: reanimator, Property 6: Outcome comparison semantics
  it("throws are equal iff name and message match; stack is ignored", () => {
    fc.assert(
      fc.property(name, text, name, text, text, text, (n1, m1, n2, m2, s1, s2) => {
        const a = { kind: "throw", name: n1, message: m1, stack: s1 } as CallOutcome;
        const b = { kind: "throw", name: n2, message: m2, stack: s2 } as CallOutcome;
        const got = compareOutcomes(a, b);
        const expected = n1 === n2 && m1 === m2;
        expect(got.equal).toBe(expected);
        if (!got.equal) expect(got.mismatchKind).toBe("error");
      }),
      { numRuns: 100 },
    );
  });

  // Feature: reanimator, Property 6: Outcome comparison semantics
  it("crash/crash and load-error/load-error are equal; other kind pairs mismatch with 'kind'", () => {
    fc.assert(
      fc.property(outcome, outcome, (a, b) => {
        const got = compareOutcomes(a, b);
        if (a.kind !== b.kind) {
          expect(got).toEqual({ equal: false, mismatchKind: "kind" });
        } else if (a.kind === "crash" || a.kind === "load-error") {
          expect(got).toEqual({ equal: true });
        }
      }),
      { numRuns: 100 },
    );
  });
});
