import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  parseBehaviorSpec,
  serializeBehaviorSpec,
  type BehaviorSpec,
  type TypeDescriptor,
} from "../../src/analyzer/behavior-spec.js";

const literal = fc.oneof(
  fc.string(),
  fc.boolean(),
  fc.double({ noNaN: true, noDefaultInfinity: true }).filter((n) => !Object.is(n, -0)),
);

const typeArb: fc.Arbitrary<TypeDescriptor> = fc.letrec<{ t: TypeDescriptor }>((tie) => ({
  t: fc.oneof(
    { depthSize: "small", maxDepth: 3 },
    fc.constantFrom<TypeDescriptor>({ kind: "string" }, { kind: "number" }, { kind: "boolean" }, { kind: "null" }, { kind: "unknown" }),
    literal.map((value): TypeDescriptor => ({ kind: "literal", value })),
    tie("t").map((element): TypeDescriptor => ({ kind: "array", element })),
    fc.array(tie("t"), { maxLength: 3 }).map((members): TypeDescriptor => ({ kind: "union", members })),
    fc
      .dictionary(fc.oneof(fc.string(), fc.constant("__proto__")), tie("t"), { maxKeys: 3 })
      // fc.dictionary yields null-prototype objects; normalize to plain objects (fromEntries keeps "__proto__" as an own key).
      .map((properties): TypeDescriptor => ({ kind: "object", properties: Object.fromEntries(Object.entries(properties)) })),
  ),
})).t;

const slotArb = fc.record({ type: typeArb, provenance: fc.constantFrom("declared", "inferred", "unknown") as fc.Arbitrary<"declared" | "inferred" | "unknown"> });
const format = fc.constantFrom("commonjs", "esm") as fc.Arbitrary<"commonjs" | "esm">;

const fnArb = fc
  .record({
    name: fc.string(),
    moduleFormat: format,
    parameters: fc.array(fc.record({ name: fc.string(), slot: slotArb }), { maxLength: 3 }),
    returnType: slotArb,
  })
  .chain((base) =>
    fc.option(fc.string(), { nil: undefined }).map((ob) => (ob === undefined ? base : { ...base, observedBehavior: ob })),
  );

const specArb: fc.Arbitrary<BehaviorSpec> = fc.record({
  schemaVersion: fc.constant(1 as const),
  package: fc.record({ name: fc.string(), version: fc.string() }),
  moduleFormat: format,
  functions: fc.array(fnArb, { minLength: 1, maxLength: 3 }),
});

describe("Property 15: behavior spec round-trip", () => {
  it("parse(serialize(spec)) deep-equals spec", () => {
    // Feature: reanimator, Property 15: Behavior spec round-trip
    // **Validates: Requirements 3.8**
    fc.assert(
      fc.property(specArb, (spec) => {
        const parsed = parseBehaviorSpec(serializeBehaviorSpec(spec));
        expect(parsed).toEqual(spec);
      }),
      { numRuns: 100 },
    );
  });
});
