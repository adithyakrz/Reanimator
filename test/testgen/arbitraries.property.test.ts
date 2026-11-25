import { describe, it } from "vitest";
import fc from "fast-check";
import type { TypeDescriptor } from "../../src/analyzer/behavior-spec.js";
import { arbitraryFor } from "../../src/testgen/arbitraries.js";

const literalArb = fc.oneof(
  fc.string(),
  fc.boolean(),
  fc.double({ noNaN: true, noDefaultInfinity: true }).filter((n) => !Object.is(n, -0)),
);

const typeArb: fc.Arbitrary<TypeDescriptor> = fc.letrec<{ t: TypeDescriptor }>((tie) => ({
  t: fc.oneof(
    { depthSize: "small", maxDepth: 3 },
    fc.constantFrom<TypeDescriptor>(
      { kind: "string" },
      { kind: "number" },
      { kind: "boolean" },
      { kind: "null" },
      { kind: "unknown" },
    ),
    literalArb.map((value): TypeDescriptor => ({ kind: "literal", value })),
    tie("t").map((element): TypeDescriptor => ({ kind: "array", element })),
    fc.array(tie("t"), { maxLength: 3 }).map((members): TypeDescriptor => ({ kind: "union", members })),
    fc
      .dictionary(fc.oneof(fc.string(), fc.constant("__proto__")), tie("t"), { maxKeys: 3 })
      .map((properties): TypeDescriptor => ({ kind: "object", properties: Object.fromEntries(Object.entries(properties)) })),
  ),
})).t;

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isJsonCompatible(v: unknown): boolean {
  if (v === null || typeof v === "string" || typeof v === "boolean") return true;
  if (typeof v === "number") return Number.isFinite(v);
  if (Array.isArray(v)) return v.every(isJsonCompatible);
  if (isPlainObject(v)) return Object.keys(v).every((k) => isJsonCompatible(v[k]));
  return false;
}

function conforms(value: unknown, type: TypeDescriptor): boolean {
  switch (type.kind) {
    case "string":
      return typeof value === "string";
    case "number":
      return typeof value === "number";
    case "boolean":
      return typeof value === "boolean";
    case "null":
      return value === null;
    case "unknown":
      return isJsonCompatible(value);
    case "literal":
      return Object.is(value, type.value);
    case "array":
      return Array.isArray(value) && value.every((e) => conforms(e, type.element));
    case "object": {
      if (!isPlainObject(value)) return false;
      const expected = Object.keys(type.properties);
      const actual = Object.keys(value);
      return (
        actual.length === expected.length &&
        expected.every(
          (k) => Object.prototype.hasOwnProperty.call(value, k) && conforms(value[k], type.properties[k]),
        )
      );
    }
    case "union":
      // An empty union falls back to unknown, which must be JSON-compatible.
      return type.members.length === 0
        ? isJsonCompatible(value)
        : type.members.some((m) => conforms(value, m));
  }
}

describe("arbitraryFor", () => {
  // Feature: reanimator, Property 2: Generated inputs conform to the declared type
  // **Validates: Requirements 4.2, 4.3**
  it("Property 2: Generated inputs conform to the declared type", () => {
    fc.assert(
      fc.property(typeArb, fc.integer(), (type, seed) => {
        const values = fc.sample(arbitraryFor(type), { seed, numRuns: 10 });
        return values.every((v) => conforms(v, type));
      }),
      { numRuns: 100 },
    );
  });

  it("unknown descriptors yield JSON-compatible values", () => {
    const values = fc.sample(arbitraryFor({ kind: "unknown" }), { seed: 1, numRuns: 50 });
    if (!values.every(isJsonCompatible)) throw new Error("non JSON-compatible value");
  });
});
