import { describe, expect, it } from "vitest";
import { buildReport, buildStoppedReport, type EquivalenceReport, type PropertyResult } from "../../src/report/report.js";
import type { DeliverableView } from "../../src/server/api-types.js";
import { describeChanges, noDeliverableMessage, revivedView } from "../../src/web/revived-view.js";

const side = (result: "pass" | "fail", mismatches = 0, timeouts = 0) => ({
  casesRun: 100,
  mismatches,
  timeouts,
  result,
  mismatchDetails: [],
  timeoutDetails: [],
});

const property = (name: string, cjs: ReturnType<typeof side>, esm: ReturnType<typeof side>): PropertyResult =>
  ({
    name,
    functionName: name,
    casesRun: 100,
    mismatches: cjs.mismatches + esm.mismatches,
    timeouts: cjs.timeouts + esm.timeouts,
    result: cjs.result === "fail" || esm.result === "fail" ? "fail" : "pass",
    entryPoints: { cjs, esm },
  }) as PropertyResult;

function report(properties: PropertyResult[], functionsCompared = 1): EquivalenceReport {
  return buildReport({
    package: { name: "demo", version: "1.0.0" },
    generatedAt: "2024-06-07T00:00:00.000Z",
    seed: 1,
    seedSource: "user",
    casesPerProperty: 100,
    functionsTotal: Math.max(1, properties.length),
    functionsCompared,
    properties,
    excludedFunctions: [],
  });
}

function stopped(step: "analyze" | "patch", reason: string): EquivalenceReport {
  return buildStoppedReport({
    package: { name: "demo", version: "1.0.0" },
    generatedAt: "2024-06-07T00:00:00.000Z",
    seed: 1,
    seedSource: "user",
    casesPerProperty: 100,
    functionsTotal: 1,
    step,
    reason,
  });
}

const deliverable: DeliverableView = {
  tarball: { file: "demo-1.0.0-reanimated.tgz", bytes: 900 },
  diff: { file: "patch.diff", bytes: 700 },
  summary: { added: ["esm/index.mjs"], modified: ["package.json"], removed: [] },
  packageRoot: "patched/node_modules/demo",
  typesCondition: false,
  downloads: { tarball: "/api/jobs/j/package.tgz", diff: "/api/jobs/j/patch.diff" },
};

describe("revived package view", () => {
  it("describes the standard patch without hardcoding it", () => {
    expect(describeChanges(deliverable.summary, false)).toBe(
      "Added an ESM entry (esm/index.mjs) and an exports map in package.json so the package works with both require() and import. No source code was modified.",
    );
    expect(describeChanges(deliverable.summary, true)).toContain("types condition");
  });

  it("lists files and drops the no-source claim when other files changed", () => {
    const text = describeChanges({ added: ["esm/index.mjs"], modified: ["package.json", "lib/a.js"], removed: ["old.js"] }, false);
    expect(text).toContain("Modified: lib/a.js.");
    expect(text).toContain("Removed: old.js.");
    expect(text).not.toContain("No source code was modified");
    expect(describeChanges({ added: ["x.mjs"], modified: [], removed: [] }, false)).toBe("Added: x.mjs. No source code was modified.");
  });

  it("labels a pass without a disclaimer, which the report page states once in its banner", () => {
    const view = revivedView(report([property("isOdd", side("pass"), side("pass"))]), deliverable);
    expect(view).toMatchObject({ kind: "available", label: "Patched, no differences found on the sampled inputs", tone: "pass", note: null });
    if (view.kind !== "available") throw new Error("expected a deliverable");
    expect(view.installCommand).toBe("npm install ./demo-1.0.0-reanimated.tgz");
    expect(view.downloads.map((d) => [d.label, d.href, d.file])).toEqual([
      ["Download patched package (.tgz)", "/api/jobs/j/package.tgz", "demo-1.0.0-reanimated.tgz"],
      ["Download patch (.diff)", "/api/jobs/j/patch.diff", "patch.diff"],
    ]);
  });

  it("names each differing function with its entry points and counts on a fail", () => {
    const view = revivedView(
      report([property("parse", side("fail", 3), side("fail", 2, 1)), property("ok", side("pass"), side("pass")), property("only", side("pass"), side("fail", 1))], 3),
      deliverable,
    );
    expect(view).toMatchObject({ label: "Patched, not verified equivalent", tone: "fail" });
    if (view.kind !== "available") throw new Error("expected a deliverable");
    expect(view.failures).toEqual([
      "parse differed through CJS and ESM: 5 mismatches and 1 timeout in 100 cases.",
      "only differed through ESM: 1 mismatch in 100 cases.",
    ]);
  });

  it("labels a run with nothing compared as not verified", () => {
    expect(revivedView(report([], 0), deliverable)).toMatchObject({ label: "Patched, not verified (no function was compared)", tone: "warn" });
  });

  it("explains stopped runs from the stop reason", () => {
    const dual = stopped("patch", "The package already ships both import and require entry points; there is nothing to patch (already dual).");
    expect(revivedView(dual, null)).toEqual({
      kind: "none",
      message: "No patched package: the package already provides both CommonJS and ESM entry points, so nothing was patched.",
    });
    expect(noDeliverableMessage(stopped("patch", "Unsupported package format: package is ESM-only; the patch covers CommonJS-only packages"))).toBe(
      "No patched package: the package is ESM-only; Reanimator only patches CommonJS-only packages.",
    );
    expect(noDeliverableMessage(stopped("analyze", "No testable exports found in demo"))).toMatch(/^No patched package: the run stopped at Analyze before anything was patched\./);
  });

  it("shows why an artifact is missing", () => {
    const view = revivedView(report([property("f", side("pass"), side("pass"))]), {
      ...deliverable,
      tarball: null,
      downloads: { tarball: null, diff: deliverable.downloads.diff },
      unavailableReason: "Packing the patched package failed: npm ERR! boom",
    });
    if (view.kind !== "available") throw new Error("expected a deliverable");
    expect(view.installCommand).toBeNull();
    expect(view.downloads.map((d) => d.label)).toEqual(["Download patch (.diff)"]);
    expect(view.missing).toBe("Packing the patched package failed: npm ERR! boom");
  });
});
