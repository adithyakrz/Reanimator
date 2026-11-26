import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { arbitraryFor } from "../../src/testgen/arbitraries.js";

describe("arbitraryFor input bias", () => {
  it("number yields small integers in 0..50 for a fixed seed", () => {
    const values = fc.sample(arbitraryFor({ kind: "number" }), { seed: 12345, numRuns: 100 }) as number[];
    const small = values.filter((n) => Number.isInteger(n) && n >= 0 && n <= 50);
    expect(small.length).toBeGreaterThan(10);
  });

  it("number still includes values outside the small-integer range", () => {
    const values = fc.sample(arbitraryFor({ kind: "number" }), { seed: 12345, numRuns: 100 }) as number[];
    expect(values.some((n) => !Number.isInteger(n) || n < -5 || n > 50)).toBe(true);
  });

  it("string yields short readable strings with letters for a fixed seed", () => {
    const values = fc.sample(arbitraryFor({ kind: "string" }), { seed: 12345, numRuns: 100 }) as string[];
    expect(values.some((s) => /[A-Z]/.test(s) && /[a-z]/.test(s))).toBe(true);
  });

  it("unknown mixes numbers, strings and other JSON values", () => {
    const values = fc.sample(arbitraryFor({ kind: "unknown" }), { seed: 12345, numRuns: 100 });
    expect(values.some((v) => typeof v === "number")).toBe(true);
    expect(values.some((v) => typeof v === "string")).toBe(true);
    expect(values.some((v) => typeof v === "object")).toBe(true);
  });

  it("is deterministic for a fixed seed", () => {
    const a = fc.sample(arbitraryFor({ kind: "number" }), { seed: 7, numRuns: 50 });
    const b = fc.sample(arbitraryFor({ kind: "number" }), { seed: 7, numRuns: 50 });
    expect(b).toEqual(a);
  });
});
