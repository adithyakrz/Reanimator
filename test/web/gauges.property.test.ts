import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { gaugeAngle, gaugeMax, patchProgress } from "../../src/web/view-models.js";
import type { StepState } from "../../src/web/view-models.js";

const SWEEP = 240;
const MIN_ANGLE = -SWEEP / 2;
const MAX_ANGLE = SWEEP / 2;

const finite = fc.double({ min: -1e9, max: 1e9, noNaN: true });
const positiveMax = fc.double({ min: 1e-6, max: 1e9, noNaN: true });
const nonFinite = fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY);

function isOneTwoFiveTimesPowerOfTen(n: number): boolean {
  const exponent = Math.floor(Math.log10(n));
  const mantissa = n / 10 ** exponent;
  return [1, 2, 5].some((m) => Math.abs(mantissa - m) < 1e-9);
}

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
  it("gaugeMax is at least the value and 10, and is 1, 2, or 5 times a power of ten", () => {
    fc.assert(
      fc.property(fc.double({ min: -1e9, max: 1e12, noNaN: true }), (value) => {
        const max = gaugeMax(value);
        expect(max).toBeGreaterThanOrEqual(value);
        expect(max).toBeGreaterThanOrEqual(10);
        expect(isOneTwoFiveTimesPowerOfTen(max)).toBe(true);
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
