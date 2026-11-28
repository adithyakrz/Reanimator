// Random testing is evidence, not formal proof.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { EntryPointResult, PropertyResult } from "../../src/report/report.js";
import { stripChart } from "../../src/web/view-models.js";

const NUM_RUNS = 100;

const entryPoint = (result: "pass" | "fail"): EntryPointResult => ({
  casesRun: 0,
  mismatches: 0,
  timeouts: 0,
  result,
  mismatchDetails: [],
  timeoutDetails: [],
});

const propertyResult: fc.Arbitrary<PropertyResult> = fc.record({
  name: fc.string({ maxLength: 20 }),
  functionName: fc.string({ maxLength: 20 }),
  casesRun: fc.nat(1000),
  mismatches: fc.nat(50),
  timeouts: fc.nat(50),
  result: fc.constantFrom<"pass" | "fail">("pass", "fail"),
}).map((p) => ({ ...p, entryPoints: { cjs: entryPoint(p.result), esm: entryPoint(p.result) } }));

const chartSize = fc.record({
  minWidth: fc.integer({ min: 1, max: 1200 }),
  height: fc.integer({ min: 1, max: 600 }),
  spacing: fc.integer({ min: 1, max: 80 }),
});

describe("stripChart", () => {
  // Feature: reanimator, Property 51: Strip chart geometry follows the real property results
  // **Validates: Requirements 15.20, 15.32**
  it("keeps one ordered, in-bounds tick per property with spikes matching the result", () => {
    fc.assert(
      fc.property(fc.array(propertyResult, { maxLength: 60 }), fc.option(chartSize, { nil: undefined }), (properties, size) => {
        const chart = size ? stripChart(properties, size) : stripChart(properties);
        const minWidth = size ? size.minWidth : 480;

        expect(chart.ticks).toHaveLength(properties.length);
        expect(chart.empty).toBe(properties.length === 0);
        expect(chart.width).toBeGreaterThanOrEqual(minWidth);

        chart.ticks.forEach((tick, i) => {
          expect(tick.index).toBe(i);
          expect(tick.functionName).toBe(properties[i].functionName);
          expect(tick.result).toBe(properties[i].result);
          expect(tick.x).toBeGreaterThanOrEqual(0);
          expect(tick.x).toBeLessThanOrEqual(chart.width);
          expect(tick.y).toBeGreaterThanOrEqual(0);
          expect(tick.y).toBeLessThanOrEqual(chart.height);
          if (i > 0) expect(tick.x).toBeGreaterThan(chart.ticks[i - 1].x);
          if (tick.result === "pass") expect(tick.y).toBeLessThan(chart.baseline);
          else expect(tick.y).toBeGreaterThan(chart.baseline);
        });

        const failTicks = chart.ticks.filter((t) => t.result === "fail").length;
        expect(failTicks).toBe(properties.filter((p) => p.result === "fail").length);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
