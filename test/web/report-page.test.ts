import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startApp, type AppEnv } from "../../src/web/app.js";
import { diffLines, DIFF_LINE_CAP, mismatchGroups, passingCollapsed, sortedPropertyRows } from "../../src/web/view-models.js";
import type { EquivalenceReport } from "../../src/report/report.js";

const WEB_DIR = join(__dirname, "..", "..", "src", "web");
const css = readFileSync(join(WEB_DIR, "styles.css"), "utf8");
const appSource = readFileSync(join(WEB_DIR, "app.ts"), "utf8");
const componentsSource = readFileSync(join(WEB_DIR, "components.ts"), "utf8");

class FakeElement {
  children: FakeElement[] = [];
  listeners: Record<string, ((e: unknown) => void)[]> = {};
  attributes: Record<string, string> = {};
  style: Record<string, string> = {};
  hidden = false;
  checked = false;
  open = false;
  focused = false;
  className = "";
  id = "";
  href = "";
  download = "";
  private text = "";
  constructor(readonly tag: string) {}
  get textContent(): string {
    return this.text + this.children.map((c) => c.textContent).join("");
  }
  set textContent(value: string) {
    this.text = value;
    this.children = [];
  }
  append(...nodes: (FakeElement | string)[]): void {
    this.children.push(...nodes.map(toNode));
  }
  appendChild(node: FakeElement): FakeElement {
    this.children.push(node);
    return node;
  }
  replaceChildren(...nodes: (FakeElement | string)[]): void {
    this.children = nodes.map(toNode);
  }
  setAttribute(name: string, value: string): void {
    this.attributes[name] = value;
  }
  addEventListener(type: string, listener: (e: unknown) => void): void {
    (this.listeners[type] ??= []).push(listener);
  }
  fire(type: string, event: unknown = {}): void {
    for (const l of this.listeners[type] ?? []) l(event);
  }
  focus(): void {
    this.focused = true;
  }
  querySelectorAll(): FakeElement[] {
    return [];
  }
  classList = {
    add: (...names: string[]): void => {
      this.className = [this.className, ...names].filter((n) => n !== "").join(" ");
    },
  };
  find(predicate: (e: FakeElement) => boolean): FakeElement[] {
    return [...(predicate(this) ? [this] : []), ...this.children.flatMap((c) => c.find(predicate))];
  }
}

function toNode(node: FakeElement | string): FakeElement {
  if (typeof node !== "string") return node;
  const text = new FakeElement("#text");
  text.textContent = node;
  return text;
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 40; i++) await Promise.resolve();
};

const side = (casesRun: number, mismatches: number, timeouts = 0, fn = "f", entryPoint: "cjs" | "esm" = "cjs") => ({
  casesRun,
  mismatches,
  timeouts,
  result: mismatches + timeouts > 0 ? "fail" : "pass",
  mismatchDetails: Array.from({ length: Math.min(mismatches, 20) }, (_, i) => ({
    functionName: fn,
    caseIndex: i,
    entryPoint,
    input: [i],
    originalResult: { kind: "return", value: 1 },
    patchedResult: { kind: "return", value: 2 },
  })),
  timeoutDetails: [],
});

const property = (fn: string, cjs: number, esm: number, timeouts = 0) => ({
  name: `${fn}: patched results equal original results`,
  functionName: fn,
  casesRun: 100,
  mismatches: cjs + esm,
  timeouts,
  result: cjs + esm + timeouts > 0 ? "fail" : "pass",
  entryPoints: { cjs: side(100, cjs, 0, fn, "cjs"), esm: side(100, esm, timeouts, fn, "esm") },
});

const baseReport = {
  schemaVersion: 1,
  package: { name: "demo", version: "1.0.0" },
  generatedAt: "2024-01-01T00:00:00.000Z",
  seed: 7,
  seedSource: "user",
  casesPerProperty: 100,
  stoppedAt: null,
  excludedFunctions: [],
  excludedNote: "",
  warnings: [],
  disclaimer: "Random testing is evidence of equivalence, not formal proof.",
};

const reportWith = (properties: ReturnType<typeof property>[], extra: Record<string, unknown> = {}) => ({
  ...baseReport,
  verdict: properties.some((p) => p.result === "fail") ? "fail" : "pass",
  functionsTotal: properties.length,
  functionsCompared: properties.length,
  properties,
  ...extra,
});

const passReport = reportWith([property("a", 0, 0), property("b", 0, 0)]);
const failReport = reportWith([
  property("p0", 0, 0),
  property("t", 0, 0, 3),
  property("m1", 2, 0),
  property("p1", 0, 0),
  property("m2", 0, 97),
  property("m3", 12, 97),
  property("m4", 1, 1),
]);
const stoppedReport = {
  ...baseReport,
  verdict: "fail",
  functionsTotal: 3,
  functionsCompared: 0,
  properties: [],
  stoppedAt: { step: "patch", reason: "The package already ships both import and require entry points; there is nothing to patch (already dual)." },
};

const deliverable = {
  tarball: { file: "demo-1.0.0-reanimated.tgz", bytes: 900 },
  diff: { file: "patch.diff", bytes: 700 },
  summary: { added: ["esm/index.mjs"], modified: ["package.json"], removed: [] },
  packageRoot: "patched/node_modules/demo",
  typesCondition: false,
  downloads: { tarball: "/api/jobs/job1/package.tgz", diff: "/api/jobs/job1/patch.diff" },
};

const DIFF = [
  "diff --git a/package.json b/package.json",
  "--- a/package.json",
  "+++ b/package.json",
  "@@ -1,3 +1,4 @@",
  ' "name": "demo",',
  '-"main": "index.js"',
  '+"exports": "<img src=x onerror=alert(1)>"',
].join("\n");

interface Opened {
  view: FakeElement;
  requested: string[];
}

async function openReport(report: unknown, delivered: unknown = deliverable, diffText = DIFF): Promise<Opened> {
  const ids = ["server-banner", "hero", "view-landing", "view-resurrect", "view-scan", "view-progress", "view-report", "assembly-line"];
  const byId = Object.fromEntries(ids.map((id) => [id, new FakeElement("div")]));
  const doc = {
    getElementById: (id: string) => byId[id] ?? null,
    createElement: (tag: string) => new FakeElement(tag),
    createElementNS: (_ns: string, tag: string) => new FakeElement(tag),
  } as unknown as Document;
  const snapshot = {
    jobId: "job1",
    package: "demo",
    steps: Object.fromEntries(["analyze", "test", "patch", "prove"].map((s) => [s, { status: "succeeded" }])),
    startedAt: "2024-01-01T00:00:00.000Z",
    status: "finished",
    verdict: (report as { verdict: string }).verdict,
    error: null,
    logsDropped: 0,
    report,
    deliverable: delivered,
  };
  const requested: string[] = [];
  const fetchImpl = (url: string): Promise<unknown> => {
    requested.push(url);
    return Promise.resolve({
      ok: url !== "/assets/plates/plates.json",
      status: url === "/assets/plates/plates.json" ? 404 : 200,
      json: () => Promise.resolve(url === "/api/jobs/job1" ? snapshot : {}),
      text: () => Promise.resolve(url.endsWith("patch.diff") ? diffText : ""),
      arrayBuffer: () => Promise.resolve(new TextEncoder().encode(JSON.stringify(report)).buffer),
    });
  };
  const env: AppEnv = {
    document: doc,
    fetch: fetchImpl as unknown as typeof fetch,
    EventSource: undefined as unknown as typeof EventSource,
    getHash: () => "#/report/job1",
    setHash: () => undefined,
    onHashChange: () => undefined,
  };
  startApp(env);
  await flush();
  return { view: byId["view-report"]!, requested };
}

const hasClass = (name: string) => (e: FakeElement): boolean => e.className.split(" ").includes(name);
const regionName = (e: FakeElement): string => e.className.split(" ").find((n) => n !== "panel" && n !== "instrument" && n !== "") || e.tag;

describe("report page order", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("puts the banner, What this means, Revived package, the stage panels and Details in that order", async () => {
    const { view } = await openReport(failReport);
    expect(view.children.map(regionName)).toEqual(["h2", "verdict-banner", "meaning", "revived", "apparatus", "analyze", "test", "patch", "prove", "details"]);
    const details = view.children.find(hasClass("details"))!;
    const panels = details.children.filter((c) => c.tag === "section").map(regionName);
    expect(panels[0]).toBe("comparison");
    expect(panels.at(-1)).toBe("evidence");
    expect(view.find(hasClass("meaning"))[0]!.find((e) => e.tag === "h3")[0]!.textContent).toBe("What this means");
  });

  it.each([
    ["PASS", passReport],
    ["FAIL", failReport],
    ["stopped", stoppedReport],
  ])("states the Disclaimer exactly once on a %s report, in the banner", async (_name, report) => {
    const { view } = await openReport(report, (report as { stoppedAt: unknown }).stoppedAt === null ? deliverable : null);
    expect(view.textContent.match(/not formal proof/g)).toHaveLength(1);
    expect(view.find(hasClass("verdict-banner"))[0]!.textContent).toMatch(/not formal proof/);
  });

  it("shows no Log panel when the report page has no log lines", async () => {
    const { view } = await openReport(passReport);
    expect(view.find(hasClass("log"))).toHaveLength(0);
    expect(view.find((e) => e.attributes.role === "log")).toHaveLength(0);
    expect(view.textContent).not.toContain("lines shown");
  });

  it("makes the tarball the orange primary on PASS and a strong secondary on FAIL", async () => {
    const tarballOf = (view: FakeElement) => view.find(hasClass("revived"))[0]!.find((e) => e.tag === "a" && e.download.endsWith(".tgz"))[0]!;
    expect(tarballOf((await openReport(passReport)).view).className).toBe("btn primary btn-large");
    expect(tarballOf((await openReport(failReport)).view).className).toBe("btn strong btn-large");
  });
});

describe("Patch panel file chips", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const chipsOf = (view: FakeElement) => view.find(hasClass("patch"))[0]!.find(hasClass("state-chip"));

  it("renders one chip per file from the patch summary: added, modified, removed in that order", async () => {
    const summary = { added: ["esm/index.mjs"], modified: ["package.json", "lib/util.js"], removed: ["legacy/old.js"] };
    const { view } = await openReport(passReport, { ...deliverable, summary });
    const chips = chipsOf(view);
    expect(chips.map((c) => c.find(hasClass("chip-name"))[0]!.textContent)).toEqual(["index.mjs", "package.json", "util.js", "old.js"]);
    expect(chips.map((c) => c.find(hasClass("chip-state"))[0]!.textContent)).toEqual(["added", "modified", "modified", "removed"]);
    expect(chips.map((c) => c.attributes.title)).toEqual(["esm/index.mjs", "package.json", "lib/util.js", "legacy/old.js"]);
    expect(chips.map((c) => c.find(hasClass("visually-hidden"))[0]!.textContent)).toEqual([
      "esm/index.mjs, ",
      "package.json, ",
      "lib/util.js, ",
      "legacy/old.js, ",
    ]);
  });

  it("renders no chips without a deliverable summary", async () => {
    const { view } = await openReport(stoppedReport, null);
    expect(chipsOf(view)).toHaveLength(0);
    expect(view.find(hasClass("patch-chips"))).toHaveLength(0);
  });
});

describe("stage gauges", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const gaugeStates = (view: FakeElement) =>
    Object.fromEntries(view.find(hasClass("gauge")).map((g) => [g.attributes["aria-label"]!.split(":")[0], g.attributes["data-state"]]));

  it("colours every gauge green on a full pass", async () => {
    expect(gaugeStates((await openReport(passReport)).view)).toEqual({
      "Functions compared": "pass",
      "Properties passed": "pass",
      Mismatches: "pass",
      "Timeout cases": "pass",
    });
  });

  it("colours gauges by proportion on a failing report", async () => {
    const states = gaugeStates((await openReport(failReport)).view);
    expect(states["Functions compared"]).toBe("pass");
    expect(states["Properties passed"]).toBe("fail");
    expect(states.Mismatches).toBe("inconclusive");
    expect(states["Timeout cases"]).toBe("inconclusive");
  });
});

describe("What the patch changed", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const diffOf = (view: FakeElement): FakeElement | undefined => view.find(hasClass("patch-diff"))[0];

  it("is closed and fetches nothing until it is opened, then renders each line as text with a kind class", async () => {
    const { view, requested } = await openReport(failReport);
    const details = diffOf(view)!;
    expect(details.tag).toBe("details");
    expect(details.attributes.open).toBeUndefined();
    expect(details.find((e) => e.tag === "summary")[0]!.textContent).toBe("What the patch changed");
    expect(requested.filter((u) => u.endsWith("patch.diff"))).toEqual([]);
    details.open = true;
    details.fire("toggle");
    await flush();
    details.fire("toggle");
    await flush();
    expect(requested.filter((u) => u.endsWith("patch.diff"))).toEqual(["/api/jobs/job1/patch.diff"]);
    const lines = details.find(hasClass("diff-line"));
    expect(lines.map((l) => l.className.split(" ")[1])).toEqual([
      "diff-header",
      "diff-header",
      "diff-header",
      "diff-hunk",
      "diff-context",
      "diff-remove",
      "diff-add",
    ]);
    expect(lines.at(-1)!.textContent).toBe('+"exports": "<img src=x onerror=alert(1)>"');
    expect(lines.at(-1)!.children).toHaveLength(0);
    const frame = details.find(hasClass("diff-frame"))[0]!;
    expect(frame.attributes).toMatchObject({ role: "region", tabindex: "0" });
    expect(frame.attributes["aria-label"]).toBeTruthy();
  });

  it("never uses innerHTML in the Dashboard sources", () => {
    expect(appSource).not.toMatch(/innerHTML|insertAdjacentHTML|outerHTML/);
    expect(componentsSource).not.toMatch(/innerHTML|insertAdjacentHTML|outerHTML/);
  });

  it("caps the lines and links to the full diff", async () => {
    const long = Array.from({ length: 450 }, (_, i) => `+line ${i}`).join("\n");
    const { view } = await openReport(failReport, deliverable, long);
    const details = diffOf(view)!;
    details.open = true;
    details.fire("toggle");
    await flush();
    expect(details.find(hasClass("diff-line"))).toHaveLength(DIFF_LINE_CAP);
    const more = details.find(hasClass("diff-more"))[0]!;
    expect(more.textContent).toContain("Showing 400 of 450 lines.");
    const link = more.find((e) => e.tag === "a")[0]!;
    expect(link.textContent).toBe("Download the full diff");
    expect(link.attributes.href).toBe("/api/jobs/job1/patch.diff");
  });

  it("opens and focuses from the link in the description", async () => {
    const { view, requested } = await openReport(passReport);
    const link = view.find(hasClass("diff-link"))[0]!;
    expect(link.attributes.href).toBe("#report-patch-changes");
    expect(diffOf(view)!.id).toBe("report-patch-changes");
    let prevented = false;
    link.fire("click", { preventDefault: () => (prevented = true) });
    await flush();
    expect(prevented).toBe(true);
    expect(diffOf(view)!.open).toBe(true);
    expect(diffOf(view)!.find((e) => e.tag === "summary")[0]!.focused).toBe(true);
    expect(requested.filter((u) => u.endsWith("patch.diff"))).toHaveLength(1);
  });

  it("is absent without a diff", async () => {
    const stopped = await openReport(stoppedReport, null);
    expect(diffOf(stopped.view)).toBeUndefined();
    expect(stopped.view.find(hasClass("diff-link"))).toHaveLength(0);
    const packFailed = await openReport(passReport, { ...deliverable, diff: null, downloads: { ...deliverable.downloads, diff: null } });
    expect(diffOf(packFailed.view)).toBeUndefined();
  });

  it("classifies diff lines and counts them without a trailing newline", () => {
    expect(diffLines("+++ b/x\n+a\n-b\n c\n@@ -1 +1 @@\n")).toEqual({
      total: 5,
      lines: [
        { kind: "header", text: "+++ b/x" },
        { kind: "add", text: "+a" },
        { kind: "remove", text: "-b" },
        { kind: "context", text: " c" },
        { kind: "hunk", text: "@@ -1 +1 @@" },
      ],
    });
    expect(diffLines("")).toEqual({ total: 0, lines: [] });
  });
});

describe("mismatch details", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("opens the first 3 mismatching functions with up to 5 rows each and collapses the rest", async () => {
    const { view } = await openReport(failReport);
    const blocks = view.find(hasClass("comparison"))[0]!.find(hasClass("property-detail"));
    expect(blocks.map((b) => b.find((e) => e.tag === "summary")[0]!.textContent.split(":")[0])).toEqual(["m1", "m2", "m3", "m4", "t"]);
    expect(blocks.map((b) => b.attributes.open !== undefined)).toEqual([true, true, true, false, false]);
    const m3 = blocks[2]!;
    expect(m3.find(hasClass("mismatch-count"))[0]!.textContent).toBe(
      "Showing 5 of 109 mismatches for m3. The report stores 32 of the 109 mismatches.",
    );
    expect(m3.find((e) => e.tag === "tbody")[0]!.children).toHaveLength(5);
    expect(m3.find(hasClass("term-label")).map((e) => e.textContent)).toContain("CJS");
  });

  it("builds the groups from real counts without a cap note when every mismatch was stored", () => {
    const groups = mismatchGroups(failReport as unknown as EquivalenceReport);
    expect(groups[0]!.caption).toBe("Showing 2 of 2 mismatches for m1.");
    expect(groups.find((g) => g.detail.functionName === "t")!.shown).toBe(0);
  });
});

describe("CJS and ESM tooltips", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("are focusable, described by a tooltip, shown on focus and hover, and hidden by Escape and blur", async () => {
    const { view } = await openReport(failReport);
    const terms = view.find(hasClass("term"));
    expect(terms.length).toBeGreaterThan(0);
    for (const term of terms) {
      const [trigger, tip] = term.children as [FakeElement, FakeElement];
      expect(trigger.attributes.tabindex).toBe("0");
      expect(trigger.attributes["aria-describedby"]).toBe(tip.id);
      expect(tip.attributes.role).toBe("tooltip");
      expect(tip.textContent).toBe("CJS = loaded with require(). ESM = loaded with import. The patch adds the ESM entry, and we test both.");
    }
    const term = terms[0]!;
    const trigger = term.children[0]!;
    expect(term.attributes["data-open"]).toBe("false");
    trigger.fire("focus");
    expect(term.attributes["data-open"]).toBe("true");
    trigger.fire("keydown", { key: "Escape" });
    expect(term.attributes["data-open"]).toBe("false");
    term.fire("mouseenter");
    expect(term.attributes["data-open"]).toBe("true");
    term.fire("mouseleave");
    expect(term.attributes["data-open"]).toBe("false");
    trigger.fire("focus");
    trigger.fire("blur");
    expect(term.attributes["data-open"]).toBe("false");
  });

  it("label the banner, the property table headers and the mismatch rows", async () => {
    const { view } = await openReport(failReport);
    expect(view.find(hasClass("verdict-banner"))[0]!.find(hasClass("term-label")).map((e) => e.textContent)).toEqual(["CJS", "ESM"]);
    const headers = view.find(hasClass("properties"))[0]!.find((e) => e.tag === "th").flatMap((th) => th.find(hasClass("term-label")));
    expect(headers.map((e) => e.textContent)).toEqual(["CJS", "ESM"]);
  });

  it("show only when open and appear in no motion rule outside the reduced-motion block", () => {
    expect(css).toMatch(/\.term-tip\s*{[^}]*display:\s*none/);
    expect(css).toMatch(/\.term\[data-open="true"\] \.term-tip\s*{[^}]*display:\s*block/);
    expect(css).not.toMatch(/\.term-tip\s*{[^}]*(transition|animation)/);
  });
});

describe("properties table", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const tableOf = async (report: unknown) => {
    const { view } = await openReport(report);
    const section = view.find(hasClass("properties"))[0]!;
    const rows = section.find((e) => e.tag === "tbody")[0]!.children;
    const toggle = section.find(hasClass("passing-toggle"))[0];
    const region = section.find((e) => e.attributes.role === "region")[0]!;
    return { rows, toggle, region };
  };
  const nameOf = (row: FakeElement): string => row.find(hasClass("property-name"))[0]!.textContent.split(":")[0]!;

  it("sorts failing rows first, then timeouts, then passes, keeping the order within each group", () => {
    const rows = [
      { id: "p0", mismatches: 0, timeouts: 0 },
      { id: "t0", mismatches: 0, timeouts: 2 },
      { id: "f0", mismatches: 1, timeouts: 0 },
      { id: "p1", mismatches: 0, timeouts: 0 },
      { id: "f1", mismatches: 3, timeouts: 1 },
    ];
    expect(sortedPropertyRows(rows).map((r) => r.id)).toEqual(["f0", "f1", "t0", "p0", "p1"]);
  });

  it("highlights failing rows with a class and a Fail badge and hides passing rows behind a toggle", async () => {
    const { rows, toggle, region } = await tableOf(failReport);
    expect(rows.map(nameOf)).toEqual(["m1", "m2", "m3", "m4", "t", "p0", "p1"]);
    expect(rows.map((r) => r.className)).toEqual([
      ...Array(4).fill("property-row property-fail"),
      "property-row property-timeout",
      ...Array(2).fill("property-row property-pass"),
    ]);
    for (const row of rows.slice(0, 5)) expect(row.find(hasClass("badge"))[0]!.textContent).toBe("Fail");
    expect(rows.slice(5).every((r) => r.hidden)).toBe(true);
    expect(toggle!.tag).toBe("button");
    expect(toggle!.textContent).toBe("Show 2 passing properties");
    expect(toggle!.attributes["aria-expanded"]).toBe("false");
    expect(toggle!.attributes["aria-controls"]).toBe(region.id);
    toggle!.fire("click");
    expect(rows.slice(5).every((r) => !r.hidden)).toBe(true);
    expect(toggle!.attributes["aria-expanded"]).toBe("true");
    expect(toggle!.textContent).toBe("Hide 2 passing properties");
  });

  it("shows up to 5 all-passing rows directly and collapses more", async () => {
    const few = await tableOf(passReport);
    expect(few.toggle).toBeUndefined();
    expect(few.rows.every((r) => !r.hidden)).toBe(true);
    const many = await tableOf(reportWith(Array.from({ length: 6 }, (_, i) => property(`p${i}`, 0, 0))));
    expect(many.toggle!.textContent).toBe("Show 6 passing properties");
    expect(passingCollapsed(0, 5)).toBe(false);
    expect(passingCollapsed(0, 6)).toBe(true);
    expect(passingCollapsed(1, 1)).toBe(true);
    expect(passingCollapsed(2, 0)).toBe(false);
  });

  it("scrolls inside a focusable, named region", async () => {
    const { region } = await tableOf(failReport);
    expect(region.attributes).toMatchObject({ role: "region", tabindex: "0", "aria-label": "Property comparison, scrolls sideways" });
    expect(css).toMatch(/\[role="region"\]\[tabindex="0"\][^{]*{[^}]*overflow-x:\s*auto/);
    expect(css).toMatch(/\.properties-table th:first-child,\s*\.properties-table td:first-child\s*{[^}]*min-width:/);
  });
});

describe("numerals", () => {
  it("sets lining figures globally and keeps them where tabular figures are used", () => {
    expect(css).toMatch(/(?:^|\n)html\s*{[^}]*font-variant-numeric:\s*lining-nums;/);
    expect(css).toMatch(/table,\s*\.gauge,\s*svg text\s*{[^}]*font-variant-numeric:\s*lining-nums tabular-nums/);
    for (const m of css.matchAll(/font-variant-numeric:\s*([^;]+);/g)) expect(m[1]).toContain("lining-nums");
  });
});
