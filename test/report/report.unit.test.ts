import { describe, expect, it } from "vitest";
import {
  DISCLAIMER,
  NO_COMPARABLE_WARNING,
  buildReport,
  computeVerdict,
  fromJson,
  toJson,
  toMarkdown,
} from "../../src/report/report.js";

describe("report generator", () => {
  it("builds an inconclusive report when the only function was excluded as flaky", () => {
    const report = buildReport({
      package: { name: "flaky-pkg", version: "1.0.0" },
      generatedAt: "2025-10-31T12:00:00.000Z",
      seed: 1,
      seedSource: "generated",
      casesPerProperty: 100,
      functionsTotal: 1,
      functionsCompared: 0,
      properties: [],
      excludedFunctions: [{ functionName: "uuid", reason: "Results differed between two original runs at case 0." }],
    });

    expect(report.verdict).toBe("inconclusive");
    expect(report.warnings).toContain(NO_COMPARABLE_WARNING);
    expect(report.warnings.some((w) => /no comparable functions/i.test(w))).toBe(true);
    expect(report.properties.flatMap((p) => [p.mismatches, p.timeouts])).toEqual([]);
    expect(computeVerdict(report)).toBe("inconclusive");

    const md = toMarkdown(report);
    expect(md).toContain("Functions compared: 0 of 1");
    expect(md).toContain(DISCLAIMER);
  });

  it("parses the design document example with fromJson and round-trips via toJson", () => {
    const entry = { casesRun: 100, mismatches: 0, timeouts: 0, result: "pass", mismatchDetails: [], timeoutDetails: [] };
    const example = {
      schemaVersion: 1,
      package: { name: "left-pad-ish", version: "1.3.0" },
      generatedAt: "2025-10-31T12:00:00.000Z",
      seed: 1337,
      seedSource: "user",
      casesPerProperty: 100,
      verdict: "pass",
      stoppedAt: null,
      functionsTotal: 2,
      functionsCompared: 1,
      properties: [
        {
          name: "pad: patched results equal original results",
          functionName: "pad",
          casesRun: 100,
          mismatches: 0,
          timeouts: 0,
          result: "pass",
          entryPoints: { cjs: entry, esm: entry },
        },
      ],
      excludedFunctions: [{ functionName: "uuid", reason: "Results differed between two original runs at case 0." }],
      excludedNote: "Listed functions were excluded from the equivalence comparison.",
      warnings: [],
      disclaimer: "Random testing is evidence of equivalence, not formal proof.",
    };
    const text = JSON.stringify(example, null, 2);

    const parsed = fromJson(text);
    expect(parsed).toEqual(example);
    expect(parsed.verdict).toBe("pass");
    expect(computeVerdict(parsed)).toBe("pass");
    expect(parsed.disclaimer).toBe(DISCLAIMER);

    expect(fromJson(toJson(parsed))).toEqual(parsed);
    expect(toJson(fromJson(toJson(parsed)))).toBe(toJson(parsed));
  });

  it("rejects text that is not an equivalence report", () => {
    expect(() => fromJson("[]")).toThrow();
    expect(() => fromJson("{}")).toThrow();
  });
});
