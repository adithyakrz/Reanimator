// Feature: reanimator, Property 24: Staleness and deprecation classification
// **Validates: Requirements 2.1, 2.2, 2.3, 2.4, 2.7, 2.9**
import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import { classify, DEFAULT_STALENESS_DAYS, type RegistryData } from "../../src/scanner/scanner";

const MS_PER_DAY = 86_400_000;
const NOW_MS = Date.UTC(2025, 0, 1);
const now = new Date(NOW_MS);

const publishTimes = fc.array(fc.integer({ min: 0, max: 3000 * MS_PER_DAY }), { minLength: 1, maxLength: 6 });
const deprecationMessage = fc.option(fc.string({ minLength: 1, maxLength: 20 }), { nil: undefined });

const registryData = fc
  .record({ ages: publishTimes, deprecated: deprecationMessage, extraTimes: fc.boolean() })
  .map(({ ages, deprecated, extraTimes }) => {
    const time: Record<string, string> = {};
    if (extraTimes) {
      time.created = new Date(NOW_MS + MS_PER_DAY).toISOString();
      time.modified = new Date(NOW_MS + 2 * MS_PER_DAY).toISOString();
    }
    ages.forEach((age, i) => {
      time[`1.0.${i}`] = new Date(NOW_MS - age).toISOString();
    });
    const versions: RegistryData["versions"] = { "1.0.0": deprecated === undefined ? {} : { deprecated } };
    const data: RegistryData = { name: "pkg", versions, time };
    return { data, newestAge: Math.min(...ages), deprecated: deprecated !== undefined };
  });

describe("classify (Property 24)", () => {
  it("deprecated iff flagged, stale iff strictly older than the threshold", () => {
    fc.assert(
      fc.property(registryData, fc.integer({ min: 0, max: 3000 }), ({ data, newestAge, deprecated }, threshold) => {
        const result = classify(data, "1.0.0", threshold, now);
        const stale = newestAge > threshold * MS_PER_DAY;
        expect(result.reasons.includes("deprecated")).toBe(deprecated);
        expect(result.reasons.includes("stale")).toBe(stale);
        expect(result.reasons).toEqual([...(deprecated ? ["deprecated"] : []), ...(stale ? ["stale"] : [])]);
        const expectedStatus = deprecated ? "deprecated" : stale ? "stale" : "ok";
        expect(result.status).toBe(expectedStatus);
        expect(result.lastPublish).toBe(new Date(NOW_MS - newestAge).toISOString());
      }),
      { numRuns: 200 },
    );
  });

  it("is not stale exactly at the threshold and stale one millisecond beyond", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 3000 }), (threshold) => {
        const at = (age: number): RegistryData => ({
          name: "pkg",
          versions: { "1.0.0": {} },
          time: { "1.0.0": new Date(NOW_MS - age).toISOString() },
        });
        expect(classify(at(threshold * MS_PER_DAY), "1.0.0", threshold, now).reasons).toEqual([]);
        expect(classify(at(threshold * MS_PER_DAY + 1), "1.0.0", threshold, now).reasons).toEqual(["stale"]);
      }),
      { numRuns: 100 },
    );
  });

  it("uses the default threshold when the supplied value is DEFAULT_STALENESS_DAYS", () => {
    expect(DEFAULT_STALENESS_DAYS).toBe(730);
    fc.assert(
      fc.property(registryData, ({ data, newestAge }) => {
        const result = classify(data, "1.0.0", DEFAULT_STALENESS_DAYS, now);
        expect(result.reasons.includes("stale")).toBe(newestAge > 730 * MS_PER_DAY);
      }),
      { numRuns: 100 },
    );
  });

  it("reports a deprecated and stale version once with both reasons", () => {
    const data: RegistryData = {
      name: "pkg",
      versions: { "1.0.0": { deprecated: "use other" } },
      time: { created: new Date(NOW_MS).toISOString(), "1.0.0": new Date(NOW_MS - 800 * MS_PER_DAY).toISOString() },
    };
    const result = classify(data, "1.0.0", DEFAULT_STALENESS_DAYS, now);
    expect(result.reasons).toEqual(["deprecated", "stale"]);
    expect(result.status).toBe("deprecated");
  });
});
