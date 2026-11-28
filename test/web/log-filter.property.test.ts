import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { JobEvent, LogLevel } from "../../src/pipeline/events.js";
import type { StepName } from "../../src/report/report.js";
import { filterLogs, logLines, type LogFilter } from "../../src/web/view-models.js";

const levels: LogLevel[] = ["info", "warn", "error"];
const steps: StepName[] = ["analyze", "test", "patch", "prove"];

const logEvent: fc.Arbitrary<JobEvent> = fc.record({
  type: fc.constant("log" as const),
  step: fc.constantFrom(...steps),
  level: fc.constantFrom(...levels),
  message: fc.string({ maxLength: 20 }),
  at: fc.constant("2024-01-01T00:00:00.000Z"),
});
const stepEvent: fc.Arbitrary<JobEvent> = fc.record({
  type: fc.constant("step" as const),
  step: fc.constantFrom(...steps),
  status: fc.constantFrom("pending", "running", "succeeded", "failed" as const),
  at: fc.constant("2024-01-01T00:00:00.000Z"),
});
const events = fc.array(fc.oneof(logEvent, stepEvent), { maxLength: 30 });

const filter: fc.Arbitrary<LogFilter> = fc.record({
  levels: fc.subarray(levels).map((l) => new Set(l)),
  steps: fc.subarray(steps).map((s) => new Set(s)),
});
const lines = events.map(logLines);
const allOn: LogFilter = { levels: new Set(levels), steps: new Set(steps) };

describe("log filter", () => {
  // Feature: reanimator, Property 47: The log filter keeps exactly the matching lines in order
  // **Validates: Requirements 15.33, 15.34**
  it("keeps exactly the matching lines in order, unchanged", () => {
    fc.assert(
      fc.property(lines, filter, (input, f) => {
        const expected = input.filter((l) => f.levels.has(l.level) && f.steps.has(l.step));
        const out = filterLogs(input, f);
        expect(out).toEqual(expected);
        out.forEach((line) => expect(input).toContain(line));
        expect(filterLogs(out, f)).toEqual(out);
      }),
      { numRuns: 100 },
    );
  });

  it("returns the input for the default filter and nothing for an empty set", () => {
    fc.assert(
      fc.property(lines, (input) => {
        expect(filterLogs(input, allOn)).toEqual(input);
        expect(filterLogs(input, { ...allOn, levels: new Set() })).toEqual([]);
        expect(filterLogs(input, { ...allOn, steps: new Set() })).toEqual([]);
      }),
      { numRuns: 100 },
    );
  });

  it("logLines returns only log events in order with 1-based positions as ids", () => {
    fc.assert(
      fc.property(events, (list) => {
        const out = logLines(list);
        const expected = list.flatMap((e, i) => (e.type === "log" ? [{ id: i + 1, at: e.at, level: e.level, step: e.step, message: e.message }] : []));
        expect(out).toEqual(expected);
      }),
      { numRuns: 100 },
    );
  });
});
