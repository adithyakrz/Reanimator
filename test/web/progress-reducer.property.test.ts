import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { JobEvent, StepName, StepStatus } from "../../src/pipeline/events.js";
import { STEP_ORDER, initialProgress, progressReducer } from "../../src/web/view-models.js";
import type { ProgressState } from "../../src/web/view-models.js";

const STATUSES: readonly StepStatus[] = ["pending", "running", "succeeded", "failed"];

const stepName = fc.constantFrom<StepName>(...STEP_ORDER);
const reason = fc.string({ minLength: 1, maxLength: 20 });

const stepEvent: fc.Arbitrary<JobEvent> = fc.oneof(
  fc.record({
    type: fc.constant("step" as const),
    step: stepName,
    status: fc.constantFrom<StepStatus>("pending", "running", "succeeded"),
    at: fc.constant("2024-01-01T00:00:00.000Z"),
  }),
  fc.record({
    type: fc.constant("step" as const),
    step: stepName,
    status: fc.constant<StepStatus>("failed"),
    reason,
    at: fc.constant("2024-01-01T00:00:00.000Z"),
  }),
);

const otherEvent: fc.Arbitrary<JobEvent> = fc.oneof(
  fc.record({
    type: fc.constant("done" as const),
    verdict: fc.constantFrom("pass" as const, "fail" as const, "inconclusive" as const),
    reportPaths: fc.constant({ json: "r.json", markdown: "r.md" }),
  }),
  fc.record({ type: fc.constant("error" as const), message: reason }),
);

const events = fc.array(fc.oneof({ weight: 4, arbitrary: stepEvent }, { weight: 1, arbitrary: otherEvent }), {
  maxLength: 40,
});

function expectConsistent(state: ProgressState): void {
  expect(Object.keys(state.steps)).toEqual([...STEP_ORDER]);
  for (const name of STEP_ORDER) {
    const step = state.steps[name];
    expect(STATUSES).toContain(step.status);
    if (step.status === "failed") {
      expect(typeof step.reason).toBe("string");
      expect(step.reason).not.toBe("");
    }
  }
}

// Feature: reanimator, Property 32: Progress reducer keeps four consistent steps
// **Validates: Requirements 11.5, 11.7**
describe("Property 32: Progress reducer keeps four consistent steps", () => {
  it("starts with all four steps pending", () => {
    const state = initialProgress();
    expect(Object.keys(state.steps)).toEqual(["analyze", "test", "patch", "prove"]);
    for (const name of STEP_ORDER) expect(state.steps[name]).toEqual({ status: "pending" });
  });

  it("keeps four valid ordered steps after every event and tracks the last event per step", () => {
    fc.assert(
      fc.property(events, (sequence) => {
        let state = initialProgress();
        const last = new Map<StepName, { status: StepStatus; reason?: string }>();
        for (const event of sequence) {
          state = progressReducer(state, event);
          if (event.type === "step") last.set(event.step, event);
          if (event.type === "error") {
            for (const [name, step] of last) if (step.status === "running") last.set(name, { status: "failed", reason: event.message });
          }
          expectConsistent(state);
          for (const name of STEP_ORDER) {
            const expected = last.get(name);
            expect(state.steps[name].status).toBe(expected?.status ?? "pending");
            if (expected?.status === "failed") expect(state.steps[name].reason).toBe(expected.reason);
          }
        }
      }),
      { numRuns: 100 },
    );
  });

  it("marks the running stage failed with the error message and keeps the error", () => {
    fc.assert(
      fc.property(stepName, reason, (step, message) => {
        const running = progressReducer(initialProgress(), { type: "step", step, status: "running", at: "2024-01-01T00:00:00.000Z" });
        const state = progressReducer(running, { type: "error", message });
        expect(state.steps[step]).toEqual({ status: "failed", reason: message });
        expect(state.error).toBe(message);
        for (const other of STEP_ORDER.filter((s) => s !== step)) expect(state.steps[other]).toEqual({ status: "pending" });
      }),
      { numRuns: 100 },
    );
  });

  it("leaves every stage alone when an error arrives with no stage running", () => {
    fc.assert(
      fc.property(reason, (message) => {
        const state = progressReducer(initialProgress(), { type: "error", message });
        expect(state.steps).toEqual(initialProgress().steps);
        expect(state.error).toBe(message);
      }),
      { numRuns: 100 },
    );
  });
});
