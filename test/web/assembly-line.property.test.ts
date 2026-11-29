import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { StepStatus } from "../../src/pipeline/events.js";
import {
  apparatusState,
  aliveLamp,
  assemblyLine,
  STATUS_LABEL,
  STEP_ORDER,
  type ProgressState,
} from "../../src/web/view-models.js";

const status = fc.constantFrom<StepStatus>("pending", "running", "succeeded", "failed");
const stepState = status.map((s) => ({ status: s }));

const progress: fc.Arbitrary<ProgressState> = fc
  .record({
    analyze: stepState,
    test: stepState,
    patch: stepState,
    prove: stepState,
    verdict: fc.option(fc.constantFrom("pass" as const, "fail" as const, "inconclusive" as const), {
      nil: undefined,
    }),
    error: fc.option(fc.string({ minLength: 1, maxLength: 10 }), { nil: undefined }),
  })
  .map(({ analyze, test, patch, prove, verdict, error }) => {
    const state: ProgressState = { steps: { analyze, test, patch, prove } };
    if (verdict !== undefined) state.verdict = verdict;
    if (error !== undefined) state.error = error;
    return state;
  });

const STATE_FOR_STATUS = { pending: "idle", running: "active", succeeded: "done", failed: "failed" } as const;

describe("Assembly_Line and Alive_Station", () => {
  // Feature: reanimator, Property 45: Assembly_Line and Alive_Station follow the job state
  // **Validates: Requirements 15.14, 15.15, 15.16**
  it("Property 45: stations and the Alive lamp follow the job state", () => {
    fc.assert(
      fc.property(progress, fc.boolean(), (p, hasJob) => {
        const line = assemblyLine(p, hasJob);
        expect(line.map((s) => s.id)).toEqual(["analyze", "test", "patch", "prove", "alive"]);
        expect(line.map((s) => s.label)).toEqual(["Analyze", "Test", "Patch", "Prove", "Alive"]);

        STEP_ORDER.forEach((step, index) => {
          const station = line[index]!;
          expect(station.state).toBe(STATE_FOR_STATUS[p.steps[step].status]);
          expect(station.statusText).toBe(STATUS_LABEL[p.steps[step].status]);
          const previous = index === 0 ? undefined : p.steps[STEP_ORDER[index - 1]!];
          expect(station.connectorLit).toBe(previous?.status === "succeeded");
        });

        const lamp = aliveLamp(p, hasJob);
        const alive = line[4]!;
        expect(alive.state).toBe(lamp);
        expect(alive.connectorLit).toBe(p.steps.prove.status === "succeeded");

        const noError = p.error === undefined;
        expect(lamp === "lit").toBe(hasJob && noError && p.verdict === "pass");
        expect(lamp === "sputtering").toBe(hasJob && noError && p.verdict === "inconclusive");
        expect(lamp === "cracked").toBe(apparatusState(p, hasJob) === "failed");
        if (!hasJob) expect(lamp).toBe("unlit");
        if (hasJob && noError && p.verdict === undefined) {
          const anyFailed = STEP_ORDER.some((step) => p.steps[step].status === "failed");
          expect(lamp).toBe(anyFailed ? "cracked" : "unlit");
        }
      }),
      { numRuns: 200 },
    );
  });
});
