import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { JobEvent, LogLevel, StepName, StepStatus } from "../../src/pipeline/events.js";
import { STEP_ORDER, initialProgress, progressReducer } from "../../src/web/view-models.js";

const AT = "2024-01-01T00:00:00.000Z";
const stepName = fc.constantFrom<StepName>(...STEP_ORDER);

const baseEvent: fc.Arbitrary<JobEvent> = fc.oneof(
  { weight: 4, arbitrary: fc.record({
    type: fc.constant("step" as const),
    step: stepName,
    status: fc.constantFrom<StepStatus>("pending", "running", "succeeded", "failed"),
    at: fc.constant(AT),
  }) },
  { weight: 1, arbitrary: fc.record({
    type: fc.constant("done" as const),
    verdict: fc.constantFrom("pass" as const, "fail" as const, "inconclusive" as const),
    reportPaths: fc.constant({ json: "r.json", markdown: "r.md" }),
  }) },
  { weight: 1, arbitrary: fc.record({ type: fc.constant("error" as const), message: fc.string() }) },
);

const logEvent: fc.Arbitrary<JobEvent> = fc.record({
  type: fc.constant("log" as const),
  step: stepName,
  level: fc.constantFrom<LogLevel>("info", "warn", "error"),
  message: fc.string(),
  at: fc.constant(AT),
});

const withLogs = fc.record({
  base: fc.array(baseEvent, { maxLength: 30 }),
  logs: fc.array(fc.record({ slot: fc.nat(30), event: logEvent }), { maxLength: 30 }),
});

function interleave(base: JobEvent[], logs: { slot: number; event: JobEvent }[]): JobEvent[] {
  const merged: JobEvent[] = [];
  for (let i = 0; i <= base.length; i++) {
    for (const log of logs) if (Math.min(log.slot, base.length) === i) merged.push(log.event);
    if (i < base.length) merged.push(base[i]!);
  }
  return merged;
}

const fold = (events: JobEvent[]) => events.reduce(progressReducer, initialProgress());

describe("log events are additive", () => {
  // Feature: reanimator, Property 49: Log events never change step state or the event order
  // **Validates: Requirements 16.6, 16.7, 16.9, 16.10**
  it("interleaved log events leave the folded state and the non-log order unchanged", () => {
    fc.assert(
      fc.property(withLogs, ({ base, logs }) => {
        const merged = interleave(base, logs);
        expect(merged.filter((e) => e.type !== "log")).toEqual(base);
        expect(merged.length).toBe(base.length + logs.length);
        expect(fold(merged)).toEqual(fold(base));
      }),
      { numRuns: 200 },
    );
  });

  // Feature: reanimator, Property 49: Log events never change step state or the event order
  // **Validates: Requirements 16.7, 16.9**
  it("the reducer returns the same state object for a log event", () => {
    fc.assert(
      fc.property(fc.array(baseEvent, { maxLength: 20 }), logEvent, (base, log) => {
        const state = fold(base);
        expect(progressReducer(state, log)).toBe(state);
      }),
      { numRuns: 100 },
    );
  });
});
