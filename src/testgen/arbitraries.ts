/**
 * Input generation shared by generated property tests and the Prover.
 * Pure: the same descriptor and seed always yield the same values.
 */
import fc from "fast-check";
import type { ExportedFunctionSpec, TypeDescriptor } from "../analyzer/behavior-spec.js";

export function arbitraryFor(type: TypeDescriptor): fc.Arbitrary<unknown> {
  switch (type.kind) {
    case "string":
      return fc.string();
    case "number":
      return fc.double();
    case "boolean":
      return fc.boolean();
    case "null":
      return fc.constant(null);
    case "array":
      return fc.array(arbitraryFor(type.element));
    case "object": {
      const shape: Record<string, fc.Arbitrary<unknown>> = {};
      for (const key of Object.keys(type.properties)) {
        Object.defineProperty(shape, key, {
          value: arbitraryFor(type.properties[key]),
          enumerable: true,
          writable: true,
          configurable: true,
        });
      }
      return fc.record(shape);
    }
    case "union":
      return type.members.length === 0
        ? fc.jsonValue()
        : fc.oneof(...type.members.map(arbitraryFor));
    case "literal":
      return fc.constant(type.value);
    case "unknown":
      return fc.jsonValue();
  }
}

/** Canonical string for a type; property order does not affect the key. */
export function typeKey(type: TypeDescriptor): string {
  switch (type.kind) {
    case "array":
      return `array<${typeKey(type.element)}>`;
    case "object": {
      const entries = Object.keys(type.properties)
        .sort()
        .map((k) => `${JSON.stringify(k)}:${typeKey(type.properties[k])}`);
      return `object{${entries.join(",")}}`;
    }
    case "union":
      return `union(${type.members.map(typeKey).join("|")})`;
    case "literal":
      return `literal(${JSON.stringify(type.value)})`;
    default:
      return type.kind;
  }
}

/** Returns `runs` argument lists; each list has one value per parameter. */
export function sampleInputs(spec: ExportedFunctionSpec, seed: number, runs: number): unknown[][] {
  if (runs <= 0) return [];
  if (spec.parameters.length === 0) return Array.from({ length: runs }, () => []);
  const args = fc.tuple(...spec.parameters.map((p) => arbitraryFor(p.slot.type)));
  return fc.sample(args, { seed, numRuns: runs }) as unknown[][];
}
