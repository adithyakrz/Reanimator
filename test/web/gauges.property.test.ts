import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { gaugeAngle, gaugeColour, patchChips, patchProgress } from "../../src/web/view-models.js";
import type { StepState } from "../../src/web/view-models.js";

const SWEEP = 240;
const MIN_ANGLE = -SWEEP / 2;
const MAX_ANGLE = SWEEP / 2;

const finite = fc.double({ min: -1e9, max: 1e9, noNaN: true });
const positiveMax = fc.double({ min: 1e-6, max: 1e9, noNaN: true });
const nonFinite = fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY);

describe("gauge values", () => {
  // Feature: reanimator, Property 55: Gauge values are clamped and monotonic
  // **Validates: Requirements 15.21, 15.41**
  it("gaugeAngle stays in the sweep, is non-decreasing, and hits both ends", () => {
    fc.assert(
      fc.property(finite, finite, positiveMax, (a, b, max) => {
        const [low, high] = a <= b ? [a, b] : [b, a];
        const lowAngle = gaugeAngle(low, max);
        const highAngle = gaugeAngle(high, max);
        expect(lowAngle).toBeGreaterThanOrEqual(MIN_ANGLE);
        expect(highAngle).toBeLessThanOrEqual(MAX_ANGLE);
        expect(highAngle).toBeGreaterThanOrEqual(lowAngle);
        expect(gaugeAngle(0, max)).toBe(MIN_ANGLE);
        expect(gaugeAngle(max, max)).toBe(MAX_ANGLE);
        expect(gaugeAngle(max + Math.abs(a), max)).toBe(MAX_ANGLE);
      }),
      { numRuns: 100 },
    );
  });

  // Feature: reanimator, Property 55: Gauge values are clamped and monotonic
  // **Validates: Requirements 15.21, 15.41**
  it("gaugeAngle returns the minimum angle for a non-finite value or a max of at most 0", () => {
    fc.assert(
      fc.property(nonFinite, positiveMax, finite, fc.double({ min: -1e9, max: 0, noNaN: true }), (bad, max, value, badMax) => {
        expect(gaugeAngle(bad, max)).toBe(MIN_ANGLE);
        expect(gaugeAngle(value, badMax)).toBe(MIN_ANGLE);
        expect(gaugeAngle(value, Number.NaN)).toBe(MIN_ANGLE);
      }),
      { numRuns: 100 },
    );
  });

  // Feature: reanimator, Property 55: Gauge values are clamped and monotonic
  // **Validates: Requirements 15.21, 15.41**
  it("patchProgress maps each status to its fraction and stopped flag", () => {
    const expected = {
      pending: { fraction: 0, stopped: false },
      running: { fraction: 0.5, stopped: false },
      succeeded: { fraction: 1, stopped: false },
      failed: { fraction: 0.5, stopped: true },
    } as const;
    fc.assert(
      fc.property(fc.constantFrom(...(Object.keys(expected) as (keyof typeof expected)[])), fc.string(), (status, reason) => {
        const step: StepState = { status, reason };
        const result = patchProgress(step);
        expect(result.fraction).toBe(expected[status].fraction);
        expect(result.stopped).toBe(expected[status].stopped);
      }),
      { numRuns: 100 },
    );
  });
});

describe("gaugeColour", () => {
  it("is green only when every counted item is good", () => {
    expect(gaugeColour(5, 5, "good")).toBe("pass");
    expect(gaugeColour(0, 40, "bad")).toBe("pass");
  });
  it("is amber for a partial share of at least one half", () => {
    expect(gaugeColour(4, 5, "good")).toBe("warn");
    expect(gaugeColour(1, 2, "good")).toBe("warn");
    expect(gaugeColour(10, 40, "bad")).toBe("warn");
    expect(gaugeColour(20, 40, "bad")).toBe("warn");
  });
  it("is crimson when most items fail", () => {
    expect(gaugeColour(2, 5, "good")).toBe("fail");
    expect(gaugeColour(0, 5, "good")).toBe("fail");
    expect(gaugeColour(21, 40, "bad")).toBe("fail");
    expect(gaugeColour(40, 40, "bad")).toBe("fail");
  });
  it("colours a bad count by its complementary good count", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 10_000 }).chain((total) => fc.tuple(fc.constant(total), fc.integer({ min: 0, max: total }))), ([total, bad]) => {
        expect(gaugeColour(bad, total, "bad")).toBe(gaugeColour(total - bad, total, "good"));
      }),
      { numRuns: 100 },
    );
  });
  it("is neutral, not green, when there is nothing to count", () => {
    expect(gaugeColour(0, 0, "good")).toBe("neutral");
    expect(gaugeColour(0, 0, "bad")).toBe("neutral");
    expect(gaugeColour(Number.NaN, 4, "good")).toBe("neutral");
  });
});

describe("patchChips", () => {
  it("lists added, then modified, then removed files with their base names", () => {
    const chips = patchChips({ added: ["esm/index.mjs"], modified: ["package.json", "lib/a.js"], removed: ["old/b.js"] });
    expect(chips).toEqual([
      { name: "index.mjs", path: "esm/index.mjs", state: "added" },
      { name: "package.json", path: "package.json", state: "modified" },
      { name: "a.js", path: "lib/a.js", state: "modified" },
      { name: "b.js", path: "old/b.js", state: "removed" },
    ]);
  });
  it("returns no chips without a summary", () => {
    expect(patchChips(undefined)).toEqual([]);
    expect(patchChips(null)).toEqual([]);
    expect(patchChips({ added: [], modified: [], removed: [] })).toEqual([]);
  });
});