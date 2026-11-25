import { describe, expect, it } from "vitest";
import fc from "fast-check";
import type { ExportedFunctionSpec, TypeDescriptor } from "../../src/analyzer/behavior-spec.js";
import { sampleInputs } from "../../src/testgen/arbitraries.js";

const typeArb: fc.Arbitrary<TypeDescriptor> = fc.letrec<{ t: TypeDescriptor }>((tie) => ({
  t: fc.oneof(
    { depthSize: "small", maxDepth: 2 },
    fc.constantFrom<TypeDescriptor>(
      { kind: "string" },
      { kind: "number" },
      { kind: "boolean" },
      { kind: "null" },
      { kind: "unknown" },
    ),
    fc.string().map((value): TypeDescriptor => ({ kind: "literal", value })),
    tie("t").map((element): TypeDescriptor => ({ kind: "array", element })),
    fc.array(tie("t"), { maxLength: 3 }).map((members): TypeDescriptor => ({ kind: "union", members })),
    fc
      .dictionary(fc.string({ maxLength: 5 }), tie("t"), { maxKeys: 3 })
      .map((properties): TypeDescriptor => ({ kind: "object", properties })),
  ),
})).t;

const specArb: fc.Arbitrary<ExportedFunctionSpec> = fc
  .array(typeArb, { maxLength: 4 })
  .map((types) => ({
    name: "fn",
    moduleFormat: "commonjs" as const,
    parameters: types.map((type, i) => ({
      name: `p${i}`,
      slot: { type, provenance: "declared" as const },
    })),
    returnType: { type: { kind: "unknown" } as TypeDescriptor, provenance: "unknown" as const },
  }));

describe("sampleInputs", () => {
  // Feature: reanimator, Property 3: Seed determinism
  // **Validates: Requirements 6.1, 6.13**
  it("Property 3: Seed determinism (sampleInputs)", () => {
    fc.assert(
      fc.property(specArb, fc.integer(), fc.integer({ min: 0, max: 20 }), (spec, seed, runs) => {
        const first = sampleInputs(spec, seed, runs);
        const second = sampleInputs(spec, seed, runs);
        expect(first).toHaveLength(runs);
        expect(second).toEqual(first);
      }),
      { numRuns: 100 },
    );
  });
});
