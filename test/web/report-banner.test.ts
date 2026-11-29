import { describe, expect, it } from "vitest";
import {
  buildReport,
  buildStoppedReport,
  MAX_DETAIL_RECORDS,
  type EntryPointResult,
  type EquivalenceReport,
  type MismatchRecord,
  type PropertyResult,
} from "../../src/report/report.js";
import {
  apparatusCause,
  comparisonCounts,
  METHOD_SENTENCE,
  mismatchSamples,
  plainTerms,
  SAMPLE_CAP,
  verdictBanner,
} from "../../src/web/view-models.js";

const base = {
  package: { name: "demo", version: "1.0.0" },
  generatedAt: "2024-01-01T00:00:00.000Z",
  seed: 1,
  seedSource: "user" as const,
  casesPerProperty: 100,
};

function mismatch(functionName: string, entryPoint: "cjs" | "esm", caseIndex: number): MismatchRecord {
  return {
    functionName,
    caseIndex,
    entryPoint,
    input: [caseIndex],
    originalResult: { kind: "return", value: 1 },
    patchedResult: { kind: "return", value: 2 },
  };
}

function entry(casesRun: number, cases: number[], fn: string, entryPoint: "cjs" | "esm", total = cases.length, timeouts = 0): EntryPointResult {
  return {
    casesRun,
    mismatches: total,
    timeouts,
    result: total === 0 && timeouts === 0 ? "pass" : "fail",
    mismatchDetails: cases.slice(0, MAX_DETAIL_RECORDS).map((i) => mismatch(fn, entryPoint, i)),
    timeoutDetails: [],
  };
}

function property(fn: string, cjs: EntryPointResult, esm: EntryPointResult): PropertyResult {
  const failed = cjs.result === "fail" || esm.result === "fail";
  return {
    name: `${fn}: patched results equal original results`,
    functionName: fn,
    casesRun: cjs.casesRun,
    mismatches: cjs.mismatches + esm.mismatches,
    timeouts: cjs.timeouts + esm.timeouts,
    result: failed ? "fail" : "pass",
    entryPoints: { cjs, esm },
  };
}

const passing = (fn: string): PropertyResult => property(fn, entry(100, [], fn, "cjs"), entry(100, [], fn, "esm"));

function compared(properties: PropertyResult[], functionsTotal = properties.length): EquivalenceReport {
  return buildReport({ ...base, functionsTotal, functionsCompared: properties.length, properties, excludedFunctions: [] });
}

describe("verdictBanner", () => {
  it("states a PASS with the real input and function counts and the fixed method sentence", () => {
    const banner = verdictBanner(compared([passing("a"), passing("b")]));
    expect(banner.text).toBe("PASS: no differences found across 200 inputs in 2 of 2 functions.");
    expect(banner.verdictClass).toBe("verdict-pass");
    expect(banner.method).toBe(METHOD_SENTENCE);
    expect(banner.method).toContain("evidence of equivalence, not formal proof");
  });

  it("counts comparisons, not inputs, when capped details hide which inputs failed", () => {
    const cases = Array.from({ length: 48 }, (_, i) => i);
    const failing = property("Request", entry(100, cases, "Request", "cjs"), entry(100, cases, "Request", "esm"));
    const report = compared([failing, ...Array.from({ length: 14 }, (_, i) => passing(`f${i}`))]);
    expect(report.properties[0]!.mismatches).toBe(96);
    expect(comparisonCounts(report).mismatchInputs).toBeNull();
    expect(verdictBanner(report).text).toBe(
      "FAIL: the patched version behaved differently from the original in 96 of 3000 comparisons (1500 inputs, each run through CommonJS and ESM), across 1 of 15 functions.",
    );
  });

  it("counts an input that fails in both CommonJS and ESM once when every detail is stored", () => {
    const failing = property("f", entry(100, [3, 7], "f", "cjs"), entry(100, [3], "f", "esm"));
    const report = compared([failing, passing("g")]);
    expect(report.properties[0]!.mismatches).toBe(3);
    expect(verdictBanner(report).text).toBe(
      "FAIL: the patched version behaved differently from the original on 2 of 200 inputs (3 of 400 comparisons, each input run through CommonJS and ESM), across 1 of 2 functions.",
    );
  });

  it("mentions timeouts separately", () => {
    const failing = property("f", entry(10, [1], "f", "cjs", 1, 2), entry(10, [], "f", "esm"));
    const text = verdictBanner(compared([failing])).text;
    expect(text).toContain("on 1 of 10 inputs");
    expect(text).toContain("across 1 of 1 function.");
    expect(text).toMatch(/ 2 of 20 comparisons timed out\.$/);
  });

  it("names the stage and the reason of a stopped run and says nothing was compared", () => {
    const report = buildStoppedReport({
      ...base,
      functionsTotal: 4,
      step: "patch",
      reason: "The package already provides both CommonJS and ESM entry points (already dual).",
    });
    expect(verdictBanner(report).text).toBe(
      "FAIL: the run stopped at Patch: No patch applied: the package already provides both CommonJS and ESM entry points. Nothing was compared.",
    );
    const other = buildStoppedReport({ ...base, functionsTotal: 1, step: "test", reason: "Generated tests do not compile" });
    expect(verdictBanner(other).text).toBe("FAIL: the run stopped at Test: Generated tests do not compile. Nothing was compared.");
  });

  it("never says PASS when no function was compared", () => {
    const report: EquivalenceReport = { ...compared([], 3), verdict: "pass" };
    const banner = verdictBanner(report);
    expect(banner.verdictText).toBe("INCONCLUSIVE");
    expect(banner.text).not.toMatch(/PASS/);
  });

  it("explains an inconclusive run from the excluded functions", () => {
    const report = buildReport({
      ...base,
      functionsTotal: 2,
      functionsCompared: 0,
      properties: [],
      excludedFunctions: [
        { functionName: "a", reason: "x" },
        { functionName: "b", reason: "y" },
      ],
    });
    expect(verdictBanner(report).text).toBe(
      "INCONCLUSIVE: no functions were compared: 2 of 2 functions were excluded because the original did not return the same results on two identical runs.",
    );
  });
});

describe("mismatchSamples", () => {
  it("caps the rows at 5 across properties and reports the real total", () => {
    const a = property("a", entry(10, [0, 1, 2], "a", "cjs"), entry(10, [0], "a", "esm"));
    const b = property("b", entry(10, [4, 5], "b", "cjs"), entry(10, [], "b", "esm"));
    const samples = mismatchSamples(compared([a, b]));
    expect(SAMPLE_CAP).toBe(5);
    expect(samples.shown).toBe(5);
    expect(samples.rows).toHaveLength(5);
    expect(samples.total).toBe(6);
    expect(samples.rows.map((r) => `${r.functionName}:${r.caseIndex}:${r.entryPoint}`)).toEqual(["a:0:CJS", "a:0:ESM", "a:1:CJS", "a:2:CJS", "b:4:CJS"]);
  });

  it("is empty with a total of 0 for a passing report", () => {
    expect(mismatchSamples(compared([passing("a")]))).toEqual({ rows: [], shown: 0, total: 0 });
  });
});

describe("apparatusCause", () => {
  it("names the stage and the reason of a stop", () => {
    const report = buildStoppedReport({ ...base, functionsTotal: 1, step: "patch", reason: "already dual" });
    expect(apparatusCause(report)).toBe("Stopped at Patch: already dual.");
  });

  it("names the main cause of a comparison fail and the match count of a pass", () => {
    const failing = property("f", entry(10, [1], "f", "cjs"), entry(10, [], "f", "esm"));
    expect(apparatusCause(compared([failing, passing("g")]))).toBe("Failed: 1 of 2 functions behaved differently.");
    expect(apparatusCause(compared([passing("a"), passing("b")]))).toBe("Alive: 2 of 2 functions matched.");
  });
});

describe("plainTerms", () => {
  it("turns glossary terms into plain words", () => {
    expect(plainTerms("Original_Version results differed")).toBe("Original version results differed");
    expect(plainTerms("the Original_Version was modified")).toBe("the original version was modified");
    expect(plainTerms("my_function stays")).toBe("my_function stays");
  });
});
