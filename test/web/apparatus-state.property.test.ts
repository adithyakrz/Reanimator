import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { aliveLamp, apparatusState, arcsOn, STEP_ORDER } from "../../src/web/view-models.js";
import type { ApparatusState, ProgressState } from "../../src/web/view-models.js";

const STATES: readonly ApparatusState[] = ["dormant", "charging", "discharging", "alive", "failed", "inconclusive"];

const stepState = fc.record({ status: fc.constantFrom("pending", "running", "succeeded", "failed") as fc.Arbitrary<"pending" | "running" | "succeeded" | "failed"> });

const progress: fc.Arbitrary<ProgressState> = fc
  .record({
    analyze: stepState,
    test: stepState,
    patch: stepState,
    prove: stepState,
    verdict: fc.option(fc.constantFrom("pass", "fail", "inconclusive") as fc.Arbitrary<"pass" | "fail" | "inconclusive">, { nil: undefined }),
    error: fc.option(fc.string(), { nil: undefined }),
  })
  .map(({ verdict, error, ...steps }) => ({
    steps,
    ...(verdict === undefined ? {} : { verdict }),
    ...(error === undefined ? {} : { error }),
  }));

function expected(p: ProgressState, hasJob: boolean): ApparatusState {
  if (!hasJob) return "dormant";
  if (p.error !== undefined) return "failed";
  if (p.verdict === "pass") return "alive";
  if (p.verdict === "inconclusive") return "inconclusive";
  if (p.verdict === "fail") return "failed";
  if (STEP_ORDER.some((s) => p.steps[s].status === "failed")) return "failed";
  const prove = p.steps.prove.status;
  return prove === "running" || prove === "succeeded" ? "discharging" : "charging";
}

describe("apparatus state", () => {
  // Feature: reanimator, Property 46: Apparatus state is a total function of the job state
  // **Validates: Requirements 15.25, 15.26, 15.42**
  it("follows the first matching rule, is alive only for an error-free pass, and arcs only while running", () => {
    fc.assert(
      fc.property(progress, fc.boolean(), (p, hasJob) => {
        const state = apparatusState(p, hasJob);
        expect(STATES).toContain(state);
        expect(state).toBe(expected(p, hasJob));
        expect(state === "alive").toBe(hasJob && p.verdict === "pass" && p.error === undefined);
        expect(arcsOn(state)).toBe(state === "charging" || state === "discharging");
        expect(aliveLamp(p, hasJob) === "lit").toBe(state === "alive");
      }),
      { numRuns: 200 },
    );
  });
});
