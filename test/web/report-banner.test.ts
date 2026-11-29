import * as fc from "fast-check";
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
  BUILD_HELP,
  METHOD_SENTENCE,
  mismatchSamples,
  plainTerms,
  SAMPLE_CAP,
  STOPPED_DISCLAIMER,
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
  const excluded = (properties: PropertyResult[], names: string[]): EquivalenceReport =>
    buildReport({
      ...base,
      functionsTotal: properties.length + names.length,
      functionsCompared: properties.length,
      properties,
      excludedFunctions: names.map((functionName) => ({ functionName, reason: "differed between two runs" })),
    });
  const stopped = (step: "analyze" | "patch" | "test", reason: string): EquivalenceReport =>
    buildStoppedReport({ ...base, functionsTotal: 4, step, reason });
  const failingFns = (n: number): PropertyResult[] =>
    Array.from({ length: n }, (_, i) => property(`f${i}`, entry(100, [], `f${i}`, "cjs"), entry(100, [1], `f${i}`, "esm")));

  it("states a PASS with the compared functions, the summed inputs and the cases per function", () => {
    const banner = verdictBanner(compared([passing("a"), passing("b")]));
    expect(banner.text).toBe("All 2 functions behave identically across 200 inputs (100 per function).");
    expect(banner.verdictText).toBe("PASS");
    expect(banner.verdictClass).toBe("verdict-pass");
    expect(banner.method).toBe(
      "We run the original and the patched package on the same seeded random inputs and compare the results. This is evidence, not formal proof.",
    );
    expect(banner.method).toBe(METHOD_SENTENCE);
  });

  it("says compared functions and names the exclusions on a PASS with excluded functions", () => {
    const banner = verdictBanner(excluded([passing("a"), passing("b")], ["c"]));
    expect(banner.lines).toEqual([
      "All 2 compared functions behave identically across 200 inputs (100 per function).",
      "1 function was excluded because the original gave different results on repeated runs.",
    ]);
  });

  it("counts only the ESM build when only ESM failed", () => {
    const cases = Array.from({ length: 97 }, (_, i) => i);
    const failing = property("Request", entry(100, [], "Request", "cjs"), entry(100, cases, "Request", "esm"));
    const banner = verdictBanner(compared([failing, ...Array.from({ length: 14 }, (_, i) => passing(`f${i}`))]));
    expect(banner.verdictText).toBe("FAIL");
    expect(banner.lines).toEqual([
      "14 of 15 functions behave identically in the original and the patched version.",
      "Request differs in 97 of 100 inputs (ESM build only).",
    ]);
    expect(banner.method).toBe(METHOD_SENTENCE);
  });

  it("gives each build its own count when both failed, never their sum", () => {
    const esm = Array.from({ length: 97 }, (_, i) => i);
    const cjs = Array.from({ length: 12 }, (_, i) => i);
    const failing = property("parse", entry(100, cjs, "parse", "cjs"), entry(100, esm, "parse", "esm"));
    const banner = verdictBanner(compared([failing]));
    expect(banner.lines[1]).toBe("parse differs in 97 of 100 inputs with ESM and 12 of 100 with CJS.");
    expect(banner.text).not.toContain("109");
  });

  it("never sums the CJS and ESM counts into one number of inputs", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 49 }), fc.integer({ min: 51, max: 100 }), fc.boolean(), (a, b, swap) => {
        const [cjs, esm] = swap ? [b, a] : [a, b];
        const failing = property("f", entry(100, [], "f", "cjs", cjs), entry(100, [], "f", "esm", esm));
        const text = verdictBanner(compared([failing])).text;
        expect(text).not.toContain(`${a + b} of`);
        expect(text).toContain(`${esm} of 100 inputs with ESM`);
        expect(text).toContain(`${cjs} of 100 with CJS`);
      }),
      { numRuns: 100 },
    );
  });

  it("states timeouts per build in the same way", () => {
    const onlyTimeouts = property("slow", entry(100, [], "slow", "cjs"), entry(100, [], "slow", "esm", 0, 3));
    expect(verdictBanner(compared([onlyTimeouts])).lines[1]).toBe("slow: 3 of 100 inputs timed out with ESM.");
    const both = property("g", entry(100, [1, 2], "g", "cjs", 2, 1), entry(100, [], "g", "esm", 0, 4));
    expect(verdictBanner(compared([both])).lines[1]).toBe(
      "g differs in 2 of 100 inputs (CJS build only); 4 of 100 inputs timed out with ESM and 1 of 100 with CJS.",
    );
  });

  it("names at most 3 failing functions and counts the rest", () => {
    const lines = verdictBanner(compared([...failingFns(5), passing("ok")])).lines;
    expect(lines[0]).toBe("1 of 6 functions behave identically in the original and the patched version.");
    expect(lines.slice(1, 4)).toEqual([
      "f0 differs in 1 of 100 inputs (ESM build only).",
      "f1 differs in 1 of 100 inputs (ESM build only).",
      "f2 differs in 1 of 100 inputs (ESM build only).",
    ]);
    expect(lines[4]).toBe("And 2 more functions differ.");
  });

  it("adds the exclusion sentence to a FAIL", () => {
    const lines = verdictBanner(excluded(failingFns(1), ["x", "y"])).lines;
    expect(lines.at(-1)).toBe("2 functions were excluded because the original gave different results on repeated runs.");
  });

  it("explains an already-dual stop without the method sentence", () => {
    const banner = verdictBanner(stopped("patch", "The package already ships both import and require entry points; there is nothing to patch (already dual)."));
    expect(banner.lines).toEqual(["No patch applied: the package already supports both require() and import.", "Nothing was compared."]);
    expect(banner.method).toBe("Random testing is evidence, not formal proof.");
    expect(banner.method).toBe(STOPPED_DISCLAIMER);
    expect(banner.text).not.toContain("We run");
  });

  it("explains an ESM-only stop", () => {
    const banner = verdictBanner(stopped("patch", "Patch failed (unsupported-format): package is ESM-only; the patch covers CommonJS-only packages"));
    expect(banner.lines).toEqual([
      "No patch applied: the package is ESM-only; Reanimator only patches CommonJS-only packages.",
      "Nothing was compared.",
    ]);
    expect(banner.method).toBe(STOPPED_DISCLAIMER);
  });

  it("explains a package that is not in the registry", () => {
    const banner = verdictBanner(stopped("analyze", "Package nope was not found in the npm registry (404)."));
    expect(banner.lines).toEqual(["The package was not found in the npm registry.", "Nothing was compared."]);
    expect(banner.method).toBe(STOPPED_DISCLAIMER);
  });

  it("uses the stage and the reason for another stop", () => {
    expect(verdictBanner(stopped("test", "Generated tests do not compile")).lines).toEqual([
      "The run stopped at Test: Generated tests do not compile.",
      "Nothing was compared.",
    ]);
  });

  it("never says PASS when no function was compared", () => {
    const report: EquivalenceReport = { ...compared([], 3), verdict: "pass" };
    const banner = verdictBanner(report);
    expect(banner.verdictText).toBe("INCONCLUSIVE");
    expect(banner.text).toBe("No functions were compared out of 3.");
    expect(banner.method).toBe(STOPPED_DISCLAIMER);
  });

  it("explains an inconclusive run from the excluded functions", () => {
    const banner = verdictBanner(excluded([], ["a", "b"]));
    expect(banner.verdictText).toBe("INCONCLUSIVE");
    expect(banner.lines).toEqual([
      "No functions were compared.",
      "2 functions were excluded because the original gave different results on repeated runs.",
    ]);
  });

  it("builds What this means from the verdict and always explains CJS and ESM", () => {
    const pass = verdictBanner(compared([passing("a")])).meaning;
    expect(pass[0]).toContain("reasonable to try");
    const esmOnly = verdictBanner(compared(failingFns(1))).meaning;
    expect(esmOnly[0]).toBe("The ESM build of the patched package behaves differently from the original; the CJS build matched.");
    expect(esmOnly[1]).toContain("not verified equivalent");
    const dual = verdictBanner(stopped("patch", "(already dual)")).meaning;
    expect(dual[0]).toContain("There is nothing to install");
    for (const meaning of [pass, esmOnly, dual]) {
      expect(meaning.length).toBeGreaterThanOrEqual(2);
      expect(meaning.length).toBeLessThanOrEqual(4);
      expect(meaning.at(-1)).toBe(BUILD_HELP);
      expect(meaning.join(" ")).not.toMatch(/not formal proof/);
    }
    expect(BUILD_HELP).toBe("CJS = loaded with require(). ESM = loaded with import. The patch adds the ESM entry, and we test both.");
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
