/**
 * Input generation shared by generated property tests and the Prover.
 * Pure: the same descriptor and seed always yield the same values.
 */
import fc from "fast-check";
import type { ExportedFunctionSpec, TypeDescriptor } from "../analyzer/behavior-spec.js";

/** Small integers and boundary values make numeric code paths (lengths, counts) reachable; the full range is kept too. */
function numberArbitrary(): fc.Arbitrary<number> {
  return fc.oneof(
    fc.integer({ min: -5, max: 50 }),
    fc.constantFrom(0, -1, 1, NaN, Infinity),
    fc.double(),
  );
}

/** JSON-compatible variant for `unknown` (Requirement 4.3): finite values only, no -0. */
function finiteNumberArbitrary(): fc.Arbitrary<number> {
  return fc.oneof(
    fc.integer({ min: -5, max: 50 }),
    fc.constantFrom(0, -1, 1),
    fc.double({ noNaN: true, noDefaultInfinity: true }).map((n) => (Object.is(n, -0) ? 0 : n)),
  );
}

/** Short strings with mixed case, spaces, punctuation and digits, alongside arbitrary strings. */
function stringArbitrary(): fc.Arbitrary<string> {
  return fc.oneof(
    fc.string(),
    fc.stringMatching(/^[A-Za-z0-9 .,;:!?_\-]{0,12}$/),
  );
}

function unknownArbitrary(): fc.Arbitrary<unknown> {
  return fc.oneof(finiteNumberArbitrary(), stringArbitrary(), fc.jsonValue());
}

export function arbitraryFor(type: TypeDescriptor): fc.Arbitrary<unknown> {
  switch (type.kind) {
    case "string":
      return stringArbitrary();
    case "number":
      return numberArbitrary();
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
        ? unknownArbitrary()
        : fc.oneof(...type.members.map(arbitraryFor));
    case "literal":
      return fc.constant(type.value);
    case "unknown":
      return unknownArbitrary();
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
