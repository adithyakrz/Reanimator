// Feature: reanimator, Property 1: Wire codec round-trip
// Random testing is evidence, not formal proof.
import { isDeepStrictEqual } from "node:util";
import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import { decode, encode, MAX_WIRE_BYTES, type Wire } from "../../src/wire/codec";

const tagKey = fc.constantFrom("$t", "v", "s", "type", "__proto__", "constructor");
const key = fc.oneof(tagKey, fc.string({ maxLength: 8 }));
const tagValue = fc.constantFrom("nan", "inf", "negzero", "bigint", "obj", "undefined", "unserializable", "oversize");

const leaf: fc.Arbitrary<unknown> = fc.oneof(
  fc.constant(undefined),
  fc.constant(null),
  fc.boolean(),
  fc.double({ noNaN: false }),
  fc.constantFrom(NaN, Infinity, -Infinity, -0, 0),
  fc.integer(),
  fc.bigInt(),
  fc.string({ maxLength: 20 }),
  tagValue,
);

const { value: wireValue } = fc.letrec<{ value: unknown; arr: unknown; obj: unknown }>((tie) => ({
  value: fc.oneof({ depthSize: "small", maxDepth: 4 }, leaf, tie("arr"), tie("obj")),
  arr: fc.array(tie("value"), { maxLength: 5 }),
  obj: fc.array(fc.tuple(key, tie("value")), { maxLength: 5 }).map((entries) => {
    const o: Record<string, unknown> = {};
    for (const [k, v] of entries) {
      Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true });
    }
    return o;
  }),
}));

describe("Property 1: Wire codec round-trip", () => {
  it("decode(encode(v)) deep-strict-equals v", () => {
    fc.assert(
      fc.property(wireValue, (v) => {
        expect(isDeepStrictEqual(decode(encode(v)), v)).toBe(true);
      }),
      { numRuns: 200 },
    );
  });

  it("survives JSON.stringify/JSON.parse unchanged", () => {
    fc.assert(
      fc.property(wireValue, (v) => {
        const wire = encode(v);
        const viaJson = JSON.parse(JSON.stringify(wire)) as Wire;
        expect(isDeepStrictEqual(viaJson, wire)).toBe(true);
        expect(isDeepStrictEqual(decode(viaJson), v)).toBe(true);
      }),
      { numRuns: 200 },
    );
  });

  it("distinguishes -0 from 0 and keeps non-finite numbers", () => {
    for (const n of [-0, 0, NaN, Infinity, -Infinity]) {
      expect(Object.is(decode(JSON.parse(JSON.stringify(encode(n))) as Wire), n)).toBe(true);
    }
  });

  it("encodes unserializable values to deterministic markers", () => {
    const sample = fc.oneof(
      fc.constant(() => 1),
      fc.constant(Symbol("s")),
      fc.constant(new Date(0)),
      fc.constant(new Map()),
      fc.constant(/x/),
    );
    fc.assert(
      fc.property(sample, wireValue, (bad, other) => {
        const v = [bad, other, { nested: bad }];
        const a = encode(v);
        const b = encode(v);
        expect(isDeepStrictEqual(a, b)).toBe(true);
        expect(JSON.stringify(a)).toContain("unserializable");
        expect(isDeepStrictEqual(decode(JSON.parse(JSON.stringify(a)) as Wire), decode(b))).toBe(true);
      }),
      { numRuns: 100 },
    );
  });

  it("encodes cycles to a deterministic marker without throwing", () => {
    const o: Record<string, unknown> = {};
    o.self = o;
    expect(isDeepStrictEqual(encode(o), encode(o))).toBe(true);
  });

  it("encodes oversize values to a deterministic marker", () => {
    fc.assert(
      fc.property(fc.integer({ min: MAX_WIRE_BYTES, max: MAX_WIRE_BYTES + 500 }), (len) => {
        const v = { big: "a".repeat(len) };
        const a = encode(v);
        expect(isDeepStrictEqual(a, encode(v))).toBe(true);
        expect((a as { $t: string }).$t).toBe("oversize");
        expect(Buffer.byteLength(JSON.stringify(a))).toBeLessThan(MAX_WIRE_BYTES);
      }),
      { numRuns: 20 },
    );
  });
});
