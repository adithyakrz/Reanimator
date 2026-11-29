import { describe, expect, it } from "vitest";
import type { EntryPointResult, EquivalenceReport, PropertyResult } from "../../src/report/report.js";
import { DISCLAIMER } from "../../src/report/report.js";
import type { SvgNode } from "../../src/web/components.js";
import { apparatusInstrument } from "../../src/web/svg/apparatus.js";
import { patchInstrument } from "../../src/web/svg/patch.js";
import {
  HASH_COMPUTING,
  HASH_NOT_SIGNATURE,
  HASH_UNAVAILABLE,
  proveInstrument,
  type HashState,
} from "../../src/web/svg/prove.js";
import { testInstrument } from "../../src/web/svg/test.js";
import {
  initialProgress,
  stripChart,
  type ApparatusState,
  type StepState,
} from "../../src/web/view-models.js";

function walk(node: SvgNode): SvgNode[] {
  return [node, ...(node.children ?? []).flatMap(walk)];
}

function find(root: SvgNode, tag: string): SvgNode[] {
  return walk(root).filter((n) => n.tag === tag);
}

function texts(root: SvgNode): string[] {
  return walk(root).flatMap((n) => (n.tag === "text" && n.text !== undefined ? [n.text] : []));
}

const entry: EntryPointResult = {
  casesRun: 10,
  mismatches: 0,
  timeouts: 0,
  result: "pass",
  mismatchDetails: [],
  timeoutDetails: [],
};

function property(functionName: string, result: "pass" | "fail"): PropertyResult {
  return {
    name: `${functionName} matches`,
    functionName,
    casesRun: 10,
    mismatches: result === "fail" ? 1 : 0,
    timeouts: 0,
    result,
    entryPoints: { cjs: entry, esm: entry },
  };
}

function reportOf(overrides: Partial<EquivalenceReport> = {}): EquivalenceReport {
  return {
    schemaVersion: 1,
    package: { name: "pkg", version: "1.0.0" },
    generatedAt: "2024-01-01T00:00:00.000Z",
    seed: 4242,
    seedSource: "user",
    casesPerProperty: 10,
    verdict: "pass",
    stoppedAt: null,
    functionsTotal: 3,
    functionsCompared: 2,
    properties: [property("a", "pass"), property("b", "pass")],
    excludedFunctions: [],
    excludedNote: "",
    warnings: [],
    disclaimer: DISCLAIMER,
    ...overrides,
  };
}

describe("testInstrument", () => {
  const properties = [property("a", "pass"), property("b", "fail"), property("c", "pass")];

  it("draws one tick per property, a circle for pass and a cross for fail", () => {
    const svg = testInstrument({ id: "t", chart: stripChart(properties), status: "failed" });
    const ticks = walk(svg).filter((n) => n.tag === "g" && n.attrs?.["data-result"] !== undefined);

    expect(ticks.map((t) => t.attrs?.["data-result"])).toEqual(["pass", "fail", "pass"]);
    expect(find(ticks[0]!, "circle")).toHaveLength(1);
    expect(find(ticks[0]!, "path")).toHaveLength(0);
    expect(find(ticks[1]!, "path")).toHaveLength(1);
    expect(find(ticks[1]!, "circle")).toHaveLength(0);
    expect(find(svg, "circle")).toHaveLength(2);
  });

  it("describes the counts in the title and desc", () => {
    const svg = testInstrument({ id: "t", chart: stripChart(properties), status: "failed" });

    expect(find(svg, "title")[0]!.text).toBe("Test strip chart: 3 properties, 2 pass, 1 fail");
    expect(find(svg, "desc")[0]!.text).toContain("3 properties, 2 pass, 1 fail");
  });

  it("draws no ticks for an empty chart and says so", () => {
    const svg = testInstrument({ id: "t", chart: stripChart([]), status: "running" });

    expect(find(svg, "circle")).toHaveLength(0);
    expect(texts(svg)).toContain("No properties yet");
  });
});

describe("patchInstrument", () => {
  const stitches = (step: StepState) => {
    const svg = patchInstrument({ id: "p", step });
    return walk(svg).filter((n) => String(n.attrs?.class ?? "").startsWith("stitch "));
  };
  const stateCount = (marks: SvgNode[], state: string) =>
    marks.filter((m) => m.attrs?.["data-state"] === state).length;

  it("leaves the seam open while pending", () => {
    const marks = stitches({ status: "pending" });
    expect(marks).toHaveLength(12);
    expect(stateCount(marks, "stitched")).toBe(0);
  });

  it("half closes the seam while running", () => {
    expect(stateCount(stitches({ status: "running" }), "stitched")).toBe(6);
  });

  it("closes the whole seam when succeeded", () => {
    expect(stateCount(stitches({ status: "succeeded" }), "stitched")).toBe(12);
  });

  it("stops the seam half way when failed and marks the open end", () => {
    const marks = stitches({ status: "failed", reason: "boom" });
    expect(stateCount(marks, "stitched")).toBe(6);
    expect(marks.filter((m) => String(m.attrs?.class).includes("stitch-stopped"))).toHaveLength(1);
  });
});

describe("proveInstrument", () => {
  const render = (report: EquivalenceReport | null, hash: HashState) => proveInstrument({ id: "c", report, hash });

  it("shows the verdict, coverage, seed, Disclaimer and the not-a-signature sentence", () => {
    const svg = render(reportOf(), { kind: "computing" });
    const all = texts(svg);

    expect(all).toContain("PASS");
    expect(all).toContain("Functions compared: 2 of 3");
    expect(all).toContain("Seed 4242 (user)");
    expect(all).toContain(DISCLAIMER);
    expect(all).toContain(HASH_NOT_SIGNATURE);
    expect(HASH_NOT_SIGNATURE).toContain("not a digital signature");
  });

  it("shows the computing and unavailable hash texts", () => {
    expect(texts(render(reportOf(), { kind: "computing" }))).toContain(HASH_COMPUTING);
    expect(texts(render(reportOf(), { kind: "unavailable" }))).toContain(HASH_UNAVAILABLE);
    expect(HASH_COMPUTING).toBe("Computing hash...");
    expect(HASH_UNAVAILABLE).toBe("Hash unavailable in this browser.");
  });

  it("shows the hex digest when the hash is ready", () => {
    const hex = "ab".repeat(32);
    const all = texts(render(reportOf(), { kind: "ready", hex }));

    expect(all).toContain(hex.slice(0, 32));
    expect(all).toContain(hex.slice(32));
    expect(all).not.toContain(HASH_COMPUTING);
  });

  it("shows the Disclaimer and the stop reason on a stopped report", () => {
    const report = reportOf({
      verdict: "inconclusive",
      stoppedAt: { step: "test", reason: "no tests" },
      functionsCompared: 0,
      properties: [],
    });
    const svg = render(report, { kind: "computing" });

    expect(texts(svg)).toContain(DISCLAIMER);
    expect(find(svg, "desc")[0]!.text).toContain("Stopped at Test: no tests.");
  });

  it("shows PASS only for a pass report", () => {
    for (const verdict of ["pass", "fail", "inconclusive"] as const) {
      const all = texts(render(reportOf({ verdict }), { kind: "computing" }));
      expect(all.includes("PASS")).toBe(verdict === "pass");
    }
    expect(texts(render(null, { kind: "computing" })).includes("PASS")).toBe(false);
  });

  it("shows Not sealed yet without a report", () => {
    expect(texts(render(null, { kind: "computing" }))).toContain("Not sealed yet");
  });
});

describe("apparatusInstrument", () => {
  const expected: Record<ApparatusState, "on" | "off"> = {
    dormant: "off",
    charging: "on",
    discharging: "on",
    alive: "off",
    failed: "off",
    inconclusive: "off",
  };

  it.each(Object.entries(expected))("sets data-state and data-arcs for %s", (state, arcs) => {
    const svg = apparatusInstrument({ id: "x", state: state as ApparatusState, progress: initialProgress() });

    expect(svg.attrs?.["data-state"]).toBe(state);
    expect(svg.attrs?.["data-arcs"]).toBe(arcs);
    expect(walk(svg).filter((n) => n.attrs?.class === "arc").length > 0).toBe(arcs === "on");
  });
});
