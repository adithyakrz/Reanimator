import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { buildStoppedReport, DISCLAIMER, type StepName } from "../../src/report/report.js";

// Feature: reanimator, Property 11: Stopped jobs produce a fail report
// **Validates: Requirements 8.10**

describe("Property 11: stopped jobs produce a fail report", () => {
  it("is fail, compares nothing, names the step and reason, and carries the disclaimer", () => {
    fc.assert(
      fc.property(
        fc.constantFrom<StepName>("analyze", "test", "patch", "prove"),
        fc.string(),
        fc.nat(50),
        (step, reason, total) => {
          const r = buildStoppedReport({
            package: { name: "p", version: "1.0.0" },
            generatedAt: "2024-01-01T00:00:00.000Z",
            seed: 1,
            seedSource: "user",
            casesPerProperty: 10,
            functionsTotal: total,
            step,
            reason,
          });
          expect(r.verdict).toBe("fail");
          expect(r.functionsCompared).toBe(0);
          expect(r.stoppedAt).toEqual({ step, reason });
          expect(r.disclaimer).toBe(DISCLAIMER);
        },
      ),
      { numRuns: 100 },
    );
  });
});
