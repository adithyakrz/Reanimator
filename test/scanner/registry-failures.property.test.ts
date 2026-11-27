// Feature: reanimator, Property 25: Registry failures yield unknown and scanning continues
// **Validates: Requirements 2.5, 2.6**
import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import { classify, scan, type RegistryData } from "../../src/scanner/scanner";
import type { RegistryResult } from "../../src/scanner/registry";
import { createFakeRegistryClient } from "../doubles/fake-registry-client";

const MS_PER_DAY = 86_400_000;
const NOW_MS = Date.UTC(2025, 0, 1);
const now = new Date(NOW_MS);
const THRESHOLD_DAYS = 730;

type Outcome =
  | { kind: "success"; ageDays: number; deprecated: boolean }
  | { kind: "timeout" }
  | { kind: "registry-error" }
  | { kind: "unparseable" }
  | { kind: "throw" };

const outcome: fc.Arbitrary<Outcome> = fc.oneof(
  fc.record({
    kind: fc.constant("success" as const),
    ageDays: fc.integer({ min: 0, max: 2000 }),
    deprecated: fc.boolean(),
  }),
  fc.constant({ kind: "timeout" as const }),
  fc.constant({ kind: "registry-error" as const }),
  fc.constant({ kind: "unparseable" as const }),
  fc.constant({ kind: "throw" as const }),
);

const packageName = fc.stringMatching(/^[a-z][a-z0-9]{0,8}$/);
const scenario = fc.uniqueArray(fc.tuple(packageName, outcome), {
  minLength: 1,
  maxLength: 12,
  selector: ([name]) => name,
});

function dataFor(name: string, ageDays: number, deprecated: boolean): RegistryData {
  return {
    name,
    versions: { "1.0.0": deprecated ? { deprecated: "gone" } : {} },
    time: { "1.0.0": new Date(NOW_MS - ageDays * MS_PER_DAY).toISOString() },
  };
}

function registryResult(name: string, o: Outcome): RegistryResult | "throw" {
  switch (o.kind) {
    case "success":
      return { ok: true, data: dataFor(name, o.ageDays, o.deprecated) };
    case "throw":
      return "throw";
    default:
      return { ok: false, reason: o.kind };
  }
}

describe("registry failures (Property 25)", () => {
  it("yields unknown for failed lookups and still classifies the rest", async () => {
    await fc.assert(
      fc.asyncProperty(scenario, async (pairs) => {
        const results = Object.fromEntries(pairs.map(([name, o]) => [name, registryResult(name, o)]));
        const dependencies = Object.fromEntries(pairs.map(([name]) => [name, "1.0.0"]));
        const registry = createFakeRegistryClient(results);

        const result = await scan(
          { kind: "content", filename: "package.json", content: JSON.stringify({ dependencies }) },
          { registry, now, stalenessThresholdDays: THRESHOLD_DAYS, concurrency: 3 },
        );

        expect(result.dependencies.map((e) => e.name).sort()).toEqual(pairs.map(([name]) => name).sort());
        for (const [name, o] of pairs) {
          const entry = result.dependencies.find((e) => e.name === name)!;
          if (o.kind === "success") {
            const expected = classify(dataFor(name, o.ageDays, o.deprecated), "1.0.0", THRESHOLD_DAYS, now);
            expect(entry.status).toBe(expected.status);
            expect(entry.reasons).toEqual(expected.reasons);
            expect(entry.unknownReason).toBeUndefined();
          } else {
            expect(entry.status).toBe("unknown");
            expect(entry.unknownReason).toBe(o.kind === "throw" ? "registry-error" : o.kind);
          }
        }
      }),
      { numRuns: 100 },
    );
  });

  it("looks up every distinct package even when earlier lookups fail", async () => {
    const registry = createFakeRegistryClient({
      a: { ok: false, reason: "timeout" },
      b: "throw",
      c: { ok: true, data: dataFor("c", 1, false) },
    });
    const result = await scan(
      { kind: "content", filename: "package.json", content: JSON.stringify({ dependencies: { a: "1.0.0", b: "1.0.0", c: "1.0.0" } }) },
      { registry, now },
    );
    expect(registry.calls.sort()).toEqual(["a", "b", "c"]);
    expect(result.dependencies.map((e) => e.status)).toEqual(["unknown", "unknown", "ok"]);
  });
});
