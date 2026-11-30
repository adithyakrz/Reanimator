import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import type { EquivalenceReport, PropertyResult } from "../../src/report/report.js";
import { DISCLAIMER } from "../../src/report/report.js";
import type { JobSummary } from "../../src/server/api-types.js";
import { startApp, type AppEnv } from "../../src/web/app.js";
import { gauge, type SvgNode } from "../../src/web/components.js";
import { analyzeInstrument } from "../../src/web/svg/analyze.js";
import { apparatusInstrument } from "../../src/web/svg/apparatus.js";
import { specimenShelf } from "../../src/web/svg/jar.js";
import { patchInstrument } from "../../src/web/svg/patch.js";
import { certificateSeal, certificateView } from "../../src/web/svg/prove.js";
import { emptyTable, failedExperiment, warmingMachine } from "../../src/web/svg/states.js";
import { testInstrument } from "../../src/web/svg/test.js";
import { anatomyFrom, initialProgress, ledgerTotals, shelfJars, stripChart } from "../../src/web/view-models.js";
import { cssViolations } from "../helpers/css-rules.js";

const WEB_DIR = join(__dirname, "..", "..", "src", "web");
const html = readFileSync(join(WEB_DIR, "index.html"), "utf8");
const css = readFileSync(join(WEB_DIR, "styles.css"), "utf8");

const NATIVE_CONTROLS = new Set(["a", "button", "input", "select", "textarea", "summary", "form", "label", "details"]);

class FakeElement {
  children: FakeElement[] = [];
  listeners: Record<string, unknown[]> = {};
  attributes: Record<string, string> = {};
  style: Record<string, string> = {};
  hidden = false;
  checked = false;
  className = "";
  id = "";
  text = "";
  constructor(readonly tag: string) {}
  set textContent(value: string) {
    this.text = value;
    this.children = [];
  }
  get textContent(): string {
    return this.text + this.children.map((c) => c.textContent).join("");
  }
  append(...nodes: (FakeElement | string)[]): void {
    this.children.push(...nodes.map((n) => (typeof n === "string" ? Object.assign(new FakeElement("#text"), { text: n }) : n)));
  }
  appendChild(node: FakeElement): FakeElement {
    this.children.push(node);
    return node;
  }
  replaceChildren(...nodes: (FakeElement | string)[]): void {
    this.children = [];
    this.append(...nodes);
  }
  setAttribute(name: string, value: string): void {
    this.attributes[name] = value;
  }
  addEventListener(type: string, listener: unknown): void {
    (this.listeners[type] ??= []).push(listener);
  }
  focus(): void {}
  querySelectorAll(): FakeElement[] {
    return [];
  }
  classList = { add: (...names: string[]): void => void (this.className = [this.className, ...names].join(" ")) };
  find(predicate: (e: FakeElement) => boolean): FakeElement[] {
    return [...(predicate(this) ? [this] : []), ...this.children.flatMap((c) => c.find(predicate))];
  }
}

function fakeDocument(): { doc: Document; byId: Record<string, FakeElement> } {
  const ids = ["server-banner", "view-landing", "view-resurrect", "view-scan", "view-progress", "view-report", "assembly-line"];
  const byId = Object.fromEntries(ids.map((id) => [id, new FakeElement("div")]));
  const doc = {
    getElementById: (id: string) => byId[id] ?? null,
    createElement: (tag: string) => new FakeElement(tag),
    createElementNS: (_ns: string, tag: string) => new FakeElement(tag),
  } as unknown as Document;
  return { doc, byId };
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
};

function walk(node: SvgNode): SvgNode[] {
  return [node, ...(node.children ?? []).flatMap(walk)];
}

function childText(svg: SvgNode, tag: "title" | "desc"): string {
  return walk(svg).find((n) => n.tag === tag && n.attrs?.id !== undefined)?.text ?? "";
}

function propertyResult(functionName: string, result: "pass" | "fail"): PropertyResult {
  const entry = { casesRun: 10, mismatches: 0, timeouts: 0, result: "pass" as const, mismatchDetails: [], timeoutDetails: [] };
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

const report: EquivalenceReport = {
  schemaVersion: 1,
  package: { name: "demo-pkg", version: "2.3.4" },
  generatedAt: "2024-01-01T00:00:00.000Z",
  seed: 4242,
  seedSource: "user",
  casesPerProperty: 10,
  verdict: "pass",
  stoppedAt: null,
  functionsTotal: 5,
  functionsCompared: 2,
  properties: [propertyResult("alpha", "pass"), propertyResult("beta", "pass")],
  excludedFunctions: [{ functionName: "gamma", reason: "needs a network" }],
  excludedNote: "",
  warnings: [],
  disclaimer: DISCLAIMER,
};

const summaries: JobSummary[] = [
  { jobId: "a", package: "one", status: "finished", verdict: "pass", startedAt: "2024-01-01T00:00:00.000Z", totals: null },
  { jobId: "b", package: "two", status: "finished", verdict: "fail", startedAt: "2024-01-02T00:00:00.000Z", totals: null },
  { jobId: "c", package: "three", status: "running", verdict: null, startedAt: "2024-01-03T00:00:00.000Z", totals: null },
];

const progress = initialProgress();

const instruments: [string, SvgNode][] = [
  ["analyze", analyzeInstrument({ id: "i-analyze", anatomy: anatomyFrom(report), status: "succeeded" })],
  ["analyze empty", analyzeInstrument({ id: "i-analyze-e", anatomy: anatomyFrom(null), status: "pending" })],
  ["apparatus", apparatusInstrument({ id: "i-app", state: "charging", progress })],
  ["patch", patchInstrument({ id: "i-patch", step: { status: "running" } })],
  ["prove seal", certificateSeal({ tone: "pass", lines: ["PASS"] })],
  ["prove draft seal", certificateSeal({ tone: "draft", lines: ["Awaiting", "Prove"] })],
  ["test", testInstrument({ id: "i-test", chart: stripChart(report.properties), status: "succeeded" })],
  ["test empty", testInstrument({ id: "i-test-e", chart: stripChart([]), status: "pending" })],
  [
    "shelf",
    specimenShelf({ id: "i-shelf", ...shelfJars(summaries), totals: ledgerTotals(summaries) }),
  ],
  ["empty table", emptyTable({ id: "i-s1", message: "Nothing here." })],
  ["warming", warmingMachine({ id: "i-s2", message: "Warming up." })],
  ["failed", failedExperiment({ id: "i-s3", message: "It broke." })],
];

describe("keyboard order and controls", () => {
  const body = html.slice(html.indexOf("<body"));

  it("makes the skip link the first focusable element and points it at an existing target", () => {
    const first = /<(a|button|input|select|textarea)\b[^>]*>|\btabindex\s*=/.exec(body)?.[0] ?? "";
    expect(first).toContain('class="skip-link"');
    const target = /href="#([^"]+)"/.exec(first)?.[1] ?? "";
    expect(target).not.toBe("");
    expect(body).toContain(`id="${target}"`);
  });

  it("uses no positive tabindex in the markup or the sources", () => {
    const sources = [html, readFileSync(join(WEB_DIR, "app.ts"), "utf8"), readFileSync(join(WEB_DIR, "components.ts"), "utf8")];
    for (const source of sources) expect(source).not.toMatch(/tabindex["']?\s*[=,]\s*["']?[1-9]/i);
  });

  const renderScreen = async (screen: string): Promise<FakeElement> => {
    const { doc, byId } = fakeDocument();
    const env: AppEnv = {
      document: doc,
      fetch: ((url: string) =>
        Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(url === "/api/jobs" ? summaries : {}) })) as unknown as typeof fetch,
      EventSource: undefined as unknown as typeof EventSource,
      getHash: () => `#/${screen}`,
      setHash: () => undefined,
      onHashChange: () => undefined,
    };
    vi.useFakeTimers();
    try {
      startApp(env);
      await flush();
    } finally {
      vi.useRealTimers();
    }
    return byId[`view-${screen}`]!;
  };

  it.each(["resurrect", "scan"])("renders every element with a handler on the %s screen as a native control or with a tabindex", async (screen) => {
    const view = await renderScreen(screen);
    const handled = view.find((e) => Object.keys(e.listeners).some((t) => ["click", "keydown", "keyup", "change", "submit"].includes(t)));
    expect(handled.length).toBeGreaterThan(0);
    for (const element of handled) {
      expect(NATIVE_CONTROLS.has(element.tag) || element.attributes.tabindex !== undefined, element.tag).toBe(true);
    }
    for (const anchor of view.find((e) => e.tag === "a")) expect(anchor.attributes.href, anchor.textContent).toBeDefined();
    expect(view.find((e) => e.attributes.role === "button")).toEqual([]);
  });

  it("gives the Resurrect screen's ledger links an href", async () => {
    const anchors = (await renderScreen("resurrect")).find((e) => e.tag === "a");
    expect(anchors.length).toBeGreaterThan(0);
    for (const anchor of anchors) expect(anchor.attributes.href, anchor.textContent).toBeDefined();
  });

  it("defines :focus-visible with a visible outline and leaves no outline removed without a replacement", () => {
    const rule = /(?:^|\n):focus-visible\s*{([^}]*)}/.exec(css)?.[1] ?? "";
    expect(rule).toMatch(/outline:\s*\d+px\s+solid\s+var\(--focus\)/);
    expect(cssViolations(css).filter((v) => v.startsWith("outline"))).toEqual([]);
  });

  it("flags an outline removal that has no replacement", () => {
    expect(cssViolations(".x:focus { outline: none; }")).not.toEqual([]);
    expect(cssViolations(".x:focus { outline: none; box-shadow: 0 0 0 3px var(--focus); }")).toEqual([]);
  });

  it("reveals the skip link on focus", () => {
    expect(css).toMatch(/\.skip-link:focus\s*{[^}]*transform:\s*translateY\(0\)/);
  });
});

describe("Assembly_Line semantics", () => {
  it("is a labelled ordered list whose active station carries aria-current", async () => {
    const { doc, byId } = fakeDocument();
    const snapshot = {
      jobId: "job1",
      package: "demo",
      steps: {
        analyze: { status: "running" },
        test: { status: "pending" },
        patch: { status: "pending" },
        prove: { status: "pending" },
      },
      startedAt: "2024-01-01T00:00:00.000Z",
      status: "running",
      verdict: null,
      error: null,
      logsDropped: 0,
    };
    class Source {
      addEventListener(): void {}
      close(): void {}
    }
    vi.useFakeTimers();
    try {
      startApp({
        document: doc,
        fetch: (() => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(snapshot) })) as unknown as typeof fetch,
        EventSource: Source as unknown as typeof EventSource,
        getHash: () => "#/progress/job1",
        setHash: () => undefined,
        onHashChange: () => undefined,
      });
      await flush();
    } finally {
      vi.useRealTimers();
    }
    const [list] = byId["assembly-line"]!.find((e) => e.tag === "ol");
    expect(list!.attributes["aria-label"]).toBe("Assembly line");
    const items = list!.children;
    expect(items.every((i) => i.tag === "li")).toBe(true);
    expect(items).toHaveLength(5);
    const current = items.filter((i) => i.attributes["aria-current"] !== undefined);
    expect(current).toHaveLength(1);
    expect(current[0]!.attributes["aria-current"]).toBe("step");
    expect(current[0]!.className).toContain("active");
  });
});

describe("SVG text alternatives", () => {
  it.each(instruments)("gives the %s Instrument role img and a title and desc that its label points at", (_name, svg) => {
    expect(svg.attrs?.role === "img" || svg.attrs?.["aria-hidden"] === "true").toBe(true);
    if (svg.attrs?.role !== "img") return;
    const ids = String(svg.attrs["aria-labelledby"]).split(" ");
    expect(ids).toHaveLength(2);
    const found = walk(svg).filter((n) => n.attrs?.id !== undefined && ids.includes(String(n.attrs.id)));
    expect(found.map((n) => n.tag).sort()).toEqual(["desc", "title"]);
    for (const node of found) expect((node.text ?? "").length).toBeGreaterThan(0);
  });

  it("marks the gauge dial svg as hidden because its value is in adjacent text", () => {
    const { doc } = fakeDocument();
    const element = gauge(doc, { label: "Cases", value: 7, max: 10, counts: "good" }) as unknown as FakeElement;
    const [dial] = element.find((e) => e.tag === "svg");
    expect(dial!.attributes["aria-hidden"]).toBe("true");
    expect(element.attributes["aria-label"]).toBe("Cases: 7 of 10");
  });

  it("states the real values of the data in the title and desc", () => {
    const certificate = certificateView({ report, hash: { kind: "ready", hex: "ab".repeat(32) }, packageSpec: "demo-pkg", proveStatus: "succeeded", runFailed: false });
    const certText = [...certificate.fields.map((f) => `${f.label} ${f.value}`), certificate.disclaimer].join(" ");
    for (const value of ["Verdict PASS", "Functions compared 2 of 5", "Seed 4242 (user)", "Cases per property 10", DISCLAIMER, "ab".repeat(32)]) {
      expect(certText).toContain(value);
    }

    const analyze = instruments[0]![1];
    expect(childText(analyze, "title")).toContain("5 functions");
    expect(childText(analyze, "desc")).toContain("2 compared");
    expect(childText(analyze, "desc")).toContain("1 excluded");

    const shelf = instruments.find(([name]) => name === "shelf")![1];
    expect(childText(shelf, "desc")).toBe("3 jobs, 1 passed, 1 failed.");

    expect(childText(patchInstrument({ id: "q", step: { status: "succeeded" } }), "desc")).toContain("12 of 12 stitches closed");
    expect(childText(apparatusInstrument({ id: "r", state: "alive", progress }), "title")).toBe("Apparatus: Alive");
    expect(childText(failedExperiment({ id: "s", message: "It broke." }), "desc")).toBe("It broke.");
  });

  it("states the property counts of the strip chart for any list of results", () => {
    const results = fc.array(fc.constantFrom<"pass" | "fail">("pass", "fail"), { minLength: 1, maxLength: 20 });
    fc.assert(
      fc.property(results, (list) => {
        const svg = testInstrument({
          id: "t",
          chart: stripChart(list.map((result, i) => propertyResult(`fn${i}`, result))),
          status: "succeeded",
        });
        const pass = list.filter((r) => r === "pass").length;
        const counts = `${list.length} properties, ${pass} pass, ${list.length - pass} fail`;
        expect(childText(svg, "title")).toContain(counts);
        expect(childText(svg, "desc")).toContain(counts);
      }),
      { numRuns: 50 },
    );
  });
});
