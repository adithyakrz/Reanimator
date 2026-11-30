import { describe, expect, it } from "vitest";
import type { EntryPointResult, EquivalenceReport, PropertyResult } from "../../src/report/report.js";
import { DISCLAIMER } from "../../src/report/report.js";
import type { SvgNode } from "../../src/web/components.js";
import { apparatusInstrument } from "../../src/web/svg/apparatus.js";
import { patchInstrument } from "../../src/web/svg/patch.js";
import {
  certificateSeal,
  certificateView,
  HASH_COMPUTING,
  HASH_NOT_SIGNATURE,
  HASH_UNAVAILABLE,
  NOT_SEALED,
  type CertificateInput,
  type HashState,
} from "../../src/web/svg/prove.js";
import { testInstrument } from "../../src/web/svg/test.js";
import {
  initialProgress,
  stripChart,
  type ApparatusState,
  type ProgressState,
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

describe("certificateView", () => {
  const input = (report: EquivalenceReport | null, hash: HashState, extra: Partial<CertificateInput> = {}): CertificateInput => ({
    report,
    hash,
    packageSpec: "pkg@^1",
    proveStatus: "pending",
    runFailed: false,
    ...extra,
  });
  const value = (report: EquivalenceReport | null, hash: HashState, key: string, extra: Partial<CertificateInput> = {}) =>
    certificateView(input(report, hash, extra)).fields.find((f) => f.key === key);

  it("fills every field from the report", () => {
    const view = certificateView(input(reportOf({ seedSource: "generated" }), { kind: "ready", hex: "ab".repeat(32) }));
    expect(view.sealed).toBe(true);
    expect(view.fields.map((f) => [f.label, f.value])).toEqual([
      ["Package", "pkg@1.0.0"],
      ["Verdict", "PASS"],
      ["Functions compared", "2 of 3"],
      ["Seed", "4242 (generated)"],
      ["Cases per property", "10"],
      ["Generated", "2024-01-01 00:00:00 UTC"],
      ["Report hash", "ab".repeat(32)],
    ]);
    expect(view.fields.find((f) => f.key === "generated")!.datetime).toBe("2024-01-01T00:00:00.000Z");
    expect(view.fields.filter((f) => f.pending)).toEqual([]);
    expect(view.disclaimer).toBe(DISCLAIMER);
    expect(HASH_NOT_SIGNATURE).toContain("not a digital signature");
  });

  it("shows the computing and unavailable hash texts as pending values", () => {
    for (const [hash, text] of [[{ kind: "computing" }, HASH_COMPUTING], [{ kind: "unavailable" }, HASH_UNAVAILABLE]] as const) {
      const field = value(reportOf(), hash, "hash")!;
      expect(field.value).toBe(text);
      expect(field.pending).toBe(true);
    }
    expect(HASH_COMPUTING).toBe("Computing hash...");
    expect(HASH_UNAVAILABLE).toBe("Hash unavailable in this browser.");
  });

  it("adds the stop as a field on a stopped report, in the apparatus wording", () => {
    const report = reportOf({ verdict: "fail", stoppedAt: { step: "test", reason: "no tests" }, functionsCompared: 0, properties: [] });
    expect(value(report, { kind: "computing" }, "stopped")!.value).toBe("Stopped at Test: no tests.");
    expect(certificateView(input(report, { kind: "computing" })).seal).toEqual({ tone: "fail", lines: ["FAIL"] });
    expect(value(reportOf(), { kind: "computing" }, "stopped")).toBeUndefined();
  });

  it("tones the seal by verdict and stamps PASS only on a pass report", () => {
    const tones = { pass: "pass", fail: "fail", inconclusive: "inconclusive" } as const;
    for (const verdict of ["pass", "fail", "inconclusive"] as const) {
      const view = certificateView(input(reportOf({ verdict }), { kind: "computing" }));
      expect(view.seal.tone).toBe(tones[verdict]);
      expect(view.seal.lines.includes("PASS")).toBe(verdict === "pass");
      expect(view.fields.find((f) => f.key === "verdict")!.tone).toBe(tones[verdict]);
    }
  });

  it("leaves the Disclaimer off when asked, for the report page", () => {
    expect(certificateView(input(reportOf(), { kind: "computing" }, { showDisclaimer: false })).disclaimer).toBeNull();
  });

  it("drafts an unsealed certificate without a report: the package and Pending everywhere else", () => {
    const view = certificateView(input(null, { kind: "unavailable" }));
    expect(view.sealed).toBe(false);
    expect(view.status).toBe(`${NOT_SEALED}. Fills in when Prove finishes.`);
    expect(view.fields[0]).toMatchObject({ key: "package", value: "pkg@^1", pending: false });
    expect(view.fields.slice(1).map((f) => [f.value, f.pending])).toEqual(Array.from({ length: 6 }, () => ["Pending", true]));
    expect(view.seal).toEqual({ tone: "draft", lines: ["Awaiting", "Prove"] });
    expect(view.hash).toBeNull();
    expect(view.disclaimer).toBeNull();
    expect(certificateView(input(null, { kind: "unavailable" }, { proveStatus: "running" })).status).toBe(`${NOT_SEALED}. Prove is running.`);
  });
});

describe("certificateSeal", () => {
  it("is decorative and carries the verdict word, with the skull mark only on FAIL", () => {
    for (const tone of ["pass", "fail", "inconclusive"] as const) {
      const svg = certificateSeal({ tone, lines: [tone.toUpperCase()] });
      expect(svg.attrs?.["aria-hidden"]).toBe("true");
      expect(svg.attrs?.class).toBe(`cert-seal seal-${tone}`);
      expect(texts(svg)).toEqual([tone.toUpperCase()]);
      expect(walk(svg).some((n) => String(n.attrs?.class ?? "").includes("seal-skull"))).toBe(tone === "fail");
      expect(walk(svg).some((n) => n.attrs?.class === "seal-wax")).toBe(true);
    }
  });

  it("draws an empty dashed outline for a draft", () => {
    const svg = certificateSeal({ tone: "draft", lines: ["Awaiting", "Prove"] });
    expect(walk(svg).some((n) => n.attrs?.class === "seal-wax")).toBe(false);
    expect(walk(svg).filter((n) => String(n.attrs?.class ?? "").startsWith("seal-outline"))).toHaveLength(2);
    expect(texts(svg)).toEqual(["Awaiting", "Prove"]);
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

  const progressOf = (statuses: StepState["status"][]): ProgressState => ({
    steps: { analyze: { status: statuses[0]! }, test: { status: statuses[1]! }, patch: { status: statuses[2]! }, prove: { status: statuses[3]! } },
  });
  const tubes = (svg: SvgNode) => walk(svg).filter((n) => n.tag === "g" && n.attrs?.["data-step"] !== undefined);

  it("draws the four stages as tubes in order, each following its step status with a mark", () => {
    const svg = apparatusInstrument({ id: "x", state: "failed", progress: progressOf(["succeeded", "running", "failed", "pending"]) });
    const found = tubes(svg);
    expect(found.map((t) => t.attrs?.["data-step"])).toEqual(["analyze", "test", "patch", "prove"]);
    expect(found.map((t) => t.attrs?.["data-status"])).toEqual(["succeeded", "running", "failed", "pending"]);
    expect(found.map((t) => t.attrs?.["data-mark"])).toEqual(["check", "spark", "skull", "none"]);
    expect(found.map((t) => t.attrs?.class)).toEqual([
      "stage-tube stage-tube-succeeded",
      "stage-tube stage-tube-running",
      "stage-tube stage-tube-failed",
      "stage-tube stage-tube-pending",
    ]);
    const classes = (t: SvgNode) => walk(t).map((n) => String(n.attrs?.class ?? ""));
    expect(classes(found[0]!)).toContain("tube-mark");
    expect(classes(found[1]!)).toContain("tube-spark");
    expect(classes(found[2]!)).toEqual(expect.arrayContaining(["tube-crack", "skull tube-skull"]));
    expect(classes(found[3]!)).not.toContain("tube-fill");
    expect(texts(svg).slice(0, 4)).toEqual(["Analyze", "Test", "Patch", "Prove"]);
  });

  it("states every stage in the desc", () => {
    const svg = apparatusInstrument({ id: "x", state: "charging", progress: progressOf(["succeeded", "running", "pending", "pending"]) });
    expect(find(svg, "desc")[0]!.text).toBe("Test is running. Stages: Analyze done, Test active, Patch waiting, Prove waiting. Arcs running.");
  });

  it("arcs only while a stage runs: two while charging, five while discharging", () => {
    const arcCount = (state: ApparatusState, statuses: StepState["status"][]) =>
      walk(apparatusInstrument({ id: "x", state, progress: progressOf(statuses) })).filter((n) => n.attrs?.class === "arc").length;
    expect(arcCount("charging", ["running", "pending", "pending", "pending"])).toBe(2);
    expect(arcCount("discharging", ["succeeded", "succeeded", "succeeded", "running"])).toBe(5);
    expect(arcCount("alive", ["succeeded", "succeeded", "succeeded", "succeeded"])).toBe(0);
    expect(arcCount("failed", ["succeeded", "failed", "pending", "pending"])).toBe(0);
  });

  it("names the state on the nameplate, once", () => {
    const labels: Record<ApparatusState, string> = {
      dormant: "Dormant",
      charging: "Charging",
      discharging: "Discharging",
      alive: "Alive",
      failed: "Failed",
      inconclusive: "Inconclusive",
    };
    for (const [state, label] of Object.entries(labels)) {
      const svg = apparatusInstrument({ id: "x", state: state as ApparatusState, progress: initialProgress() });
      const plate = walk(svg).filter((n) => String(n.attrs?.class ?? "").startsWith("nameplate-text"));
      expect(plate.map((n) => n.text)).toEqual([label]);
      expect(texts(svg).filter((t) => t === label)).toHaveLength(1);
    }
  });

  it("puts the skull plate on the coil and a crimson electrode only when failed", () => {
    for (const state of Object.keys(expected) as ApparatusState[]) {
      const svg = apparatusInstrument({ id: "x", state, progress: initialProgress() });
      expect(walk(svg).some((n) => String(n.attrs?.class ?? "").includes("apparatus-skull"))).toBe(state === "failed");
      expect(find(svg, "circle")[0]!.attrs?.class).toBe(`electrode electrode-${state}`);
    }
  });
});