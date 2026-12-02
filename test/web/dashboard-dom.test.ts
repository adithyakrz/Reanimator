import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseRoute, startApp, type AppEnv } from "../../src/web/app.js";
import { INTERNAL_ERROR_SENTENCE } from "../../src/web/view-models.js";

const WEB_DIR = join(__dirname, "..", "..", "src", "web");
const html = readFileSync(join(WEB_DIR, "index.html"), "utf8");
const css = readFileSync(join(WEB_DIR, "styles.css"), "utf8");
const appSource = readFileSync(join(WEB_DIR, "app.ts"), "utf8");

class FakeElement {
  children: FakeElement[] = [];
  listeners: Record<string, ((e: unknown) => void)[]> = {};
  attributes: Record<string, string> = {};
  hidden = false;
  checked = false;
  private entered = "";
  get value(): string {
    return this.attributes.value ?? this.entered;
  }
  set value(next: string) {
    this.entered = next;
  }
  focused = false;
  querySelectorAll(selector: string): FakeElement[] {
    const name = /\[name="([^"]+)"\]/.exec(selector)?.[1];
    return this.find((e) => e !== this && e.tag === "input" && e.attributes.name === name);
  }
  focus(): void {
    this.focused = true;
  }
  style: Record<string, string> = {};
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

function fakeDocument(): { doc: Document; byId: Record<string, FakeElement> } {
  const ids = ["server-banner", "hero", "view-landing", "view-resurrect", "view-scan", "view-progress", "view-report", "assembly-line"];
  const byId = Object.fromEntries(ids.map((id) => [id, new FakeElement("div")]));
  const doc = {
    getElementById: (id: string) => byId[id] ?? null,
    createElement: (tag: string) => new FakeElement(tag),
    createElementNS: (_ns: string, tag: string) => new FakeElement(tag),
  } as unknown as Document;
  return { doc, byId };
}

const report = {
  package: { name: "demo", version: "1.0.0" },
  seed: 1,
  verdict: "pass",
  functionsCompared: 2,
  functionsTotal: 3,
  properties: [],
  excludedFunctions: [],
};

function envFor(doc: Document, fetchImpl: () => Promise<unknown>, hash: string): AppEnv {
  return {
    document: doc,
    fetch: fetchImpl as unknown as typeof fetch,
    EventSource: undefined as unknown as typeof EventSource,
    getHash: () => hash,
    setHash: () => undefined,
    onHashChange: () => undefined,
  };
}

class FakeEventSource {
  listeners: Record<string, ((e: unknown) => void)[]> = {};
  constructor(readonly url: string) {}
  addEventListener(type: string, listener: (e: unknown) => void): void {
    (this.listeners[type] ??= []).push(listener);
  }
  close(): void {}
  emit(type: string, payload: unknown): void {
    for (const l of this.listeners[type] ?? []) l({ data: JSON.stringify(payload) });
  }
}

const STEPS = ["analyze", "test", "patch", "prove"] as const;

function stations(root: FakeElement): FakeElement[] {
  return root.find((e) => e.tag === "li" && e.className.startsWith("station "));
}

function labState(root: FakeElement): FakeElement {
  return root.find((e) => e.className === "lab-state")[0]!;
}

function statusOf(station: FakeElement): string {
  return station.find((e) => e.className === "status")[0]!.textContent;
}

const runningSnapshot = {
  jobId: "job1",
  package: "demo",
  steps: Object.fromEntries(STEPS.map((step) => [step, { status: "pending" }])),
  startedAt: "2024-01-01T00:00:00.000Z",
  status: "running",
  verdict: null,
  error: null,
  logsDropped: 0,
};

const snapshotFetch = (snapshot: unknown, status = 200) => (url: string): Promise<unknown> =>
  Promise.resolve({
    ok: status === 200,
    status,
    json: () => Promise.resolve(url === "/api/jobs/job1" ? snapshot : {}),
    arrayBuffer: () => Promise.resolve(new TextEncoder().encode(JSON.stringify((snapshot as { report?: unknown } | null)?.report ?? report)).buffer),
  });

async function runJob(events: { type: string; [key: string]: unknown }[]): Promise<FakeElement> {
  const { doc, byId } = fakeDocument();
  const sources: FakeEventSource[] = [];
  const env = envFor(doc, snapshotFetch(runningSnapshot) as () => Promise<unknown>, "#/progress/job1");
  env.EventSource = class extends FakeEventSource {
    constructor(url: string) {
      super(url);
      sources.push(this);
    }
  } as unknown as typeof EventSource;
  startApp(env);
  await flush();
  for (const event of events) sources[0]!.emit(event.type, event);
  return byId["assembly-line"]!;
}

const validPlate = {
  id: "analyze-1",
  slot: "analyze",
  file: "plates/analyze.svg",
  title: "Anatomical Study",
  alt: "An anatomical engraving",
  source: "Wellcome Collection",
  sourceUrl: "https://wellcomecollection.org/works/abc",
  creator: "A. Engraver",
  rights: "Public Domain Mark",
  attribution: "Credit: Wellcome Collection",
};

async function runWithManifest(
  manifest: { status: number; body: string } | "network-error",
): Promise<{ progress: FakeElement; requested: string[] }> {
  const { doc, byId } = fakeDocument();
  const requested: string[] = [];
  const sources: FakeEventSource[] = [];
  const base = snapshotFetch(runningSnapshot);
  const fetchImpl = (url: string): Promise<unknown> => {
    requested.push(url);
    if (url !== "/assets/plates/plates.json") return base(url);
    if (manifest === "network-error") return Promise.reject(new Error("down"));
    return Promise.resolve({
      ok: manifest.status === 200,
      status: manifest.status,
      text: () => Promise.resolve(manifest.body),
    });
  };
  const env = envFor(doc, fetchImpl as () => Promise<unknown>, "#/progress/job1");
  env.EventSource = class extends FakeEventSource {
    constructor(url: string) {
      super(url);
      sources.push(this);
    }
  } as unknown as typeof EventSource;
  startApp(env);
  await flush();
  return { progress: byId["view-progress"]!, requested };
}

const plateFigures = (root: FakeElement): FakeElement[] =>
  root.find((e) => e.tag === "figure" && e.className === "plate");

describe("Plate loader", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const unusable: [string, { status: number; body: string } | "network-error"][] = [
    ["missing (404)", { status: 404, body: "" }],
    ["invalid", { status: 200, body: "{not json" }],
    ["empty", { status: 200, body: JSON.stringify({ schemaVersion: 1, plates: [] }) }],
    ["unreachable", "network-error"],
  ];

  for (const [name, manifest] of unusable) {
    it(`renders no figure.plate and a complete Dashboard when the manifest is ${name}`, async () => {
      const { progress } = await runWithManifest(manifest);
      expect(plateFigures(progress)).toHaveLength(0);
      for (const region of ["instrument analyze", "instrument test", "instrument patch", "instrument prove"]) {
        expect(progress.find((e) => e.className.includes(region))).not.toHaveLength(0);
      }
    });
  }

  it("renders one figure with its attribution text for a valid manifest", async () => {
    const body = JSON.stringify({ schemaVersion: 1, plates: [validPlate] });
    const { progress } = await runWithManifest({ status: 200, body });
    const figures = plateFigures(progress);
    expect(figures).toHaveLength(1);
    const figure = figures[0]!;
    const img = figure.find((e) => e.tag === "img")[0] as unknown as { alt: string; src: string };
    expect(img.alt).toBe(validPlate.alt);
    expect(img.src).toBe("/assets/plates/analyze.svg");
    const caption = figure.find((e) => e.tag === "figcaption")[0]!.textContent;
    for (const text of [validPlate.title, validPlate.creator, validPlate.source, validPlate.rights, validPlate.attribution]) {
      expect(caption).toContain(text);
    }
    expect(figure.find((e) => e.tag === "a")[0]!.href).toBe(validPlate.sourceUrl);
  });

  it("makes no request outside the origin", async () => {
    const body = JSON.stringify({ schemaVersion: 1, plates: [validPlate] });
    const { requested } = await runWithManifest({ status: 200, body });
    expect(requested).toContain("/assets/plates/plates.json");
    for (const url of requested) expect(url).toMatch(/^\/(?!\/)/);
  });
});

const allSucceeded = STEPS.map((step) => ({ type: "step", step, status: "succeeded" }));

const flush = async (): Promise<void> => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
};

describe("Dashboard DOM", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("has a title containing Reanimator", () => {
    expect(html).toMatch(/<title>[^<]*Reanimator[^<]*<\/title>/);
  });

  it("links the header nav only to the Resurrect, Scan, Progress and Report screens", () => {
    const nav = /<nav[^>]*>([\s\S]*?)<\/nav>/.exec(html)?.[1] ?? "";
    expect([...nav.matchAll(/href="([^"]+)"/g)].map((m) => m[1])).toEqual(["#/resurrect", "#/scan", "#/progress", "#/report"]);
  });

  it("makes the header brand a named link to the landing page with a visible focus state", () => {
    const brand = /<h1 class="brand">([\s\S]*?)<\/h1>/.exec(html)?.[1] ?? "";
    expect(brand).toMatch(/<a class="brand-link" href="\/" aria-label="Reanimator[^"]*">Reanimator<\/a>/);
    expect(css).toMatch(/\.brand-link:focus-visible\s*{[^}]*border-bottom-color:\s*var\(--accent\)/);
  });

  it("declares the unreachable-server banner text", () => {
    expect(html).toContain("The Reanimator server is unreachable.");
  });

  it("shows the not-yet-scanned empty state on the Scan screen", () => {
    const { doc, byId } = fakeDocument();
    startApp(envFor(doc, () => Promise.resolve({ ok: true }), "#/scan"));
    expect(byId["view-scan"]!.textContent).toContain("No manifest scanned yet.");
  });

  it("shows the banner when fetch fails", async () => {
    const { doc, byId } = fakeDocument();
    startApp(envFor(doc, () => Promise.reject(new Error("down")), "#/resurrect"));
    await flush();
    expect(byId["server-banner"]!.hidden).toBe(false);
  });

  it("hides the banner when the server is reachable", async () => {
    const { doc, byId } = fakeDocument();
    byId["server-banner"]!.hidden = true;
    startApp(envFor(doc, () => Promise.resolve({ ok: true }), "#/resurrect"));
    await flush();
    expect(byId["server-banner"]!.hidden).toBe(true);
  });

  it("renders JSON and Markdown download links and no coverage headline under the banner", async () => {
    const { doc, byId } = fakeDocument();
    const finished = { ...runningSnapshot, status: "finished", verdict: "pass", report };
    startApp(envFor(doc, snapshotFetch(finished) as () => Promise<unknown>, "#/report/job1"));
    await flush();
    const view = byId["view-report"]!;
    const classes = view.children.map((c) => c.className);
    expect(classes.slice(1, 3)).toEqual(["verdict-banner", "meaning"]);
    expect(view.children.some((c) => c.className === "coverage")).toBe(false);
    const links = view.find((e) => e.tag === "a");
    expect(links.map((l) => [l.textContent, hrefOf(l)])).toEqual([
      ["Download JSON", "/api/jobs/job1/report.json"],
      ["Download Markdown", "/api/jobs/job1/report.md"],
      ["Back to the ledger", "#/resurrect"],
      ["Start a new resurrection", "#/resurrect"],
    ]);
  });

  it("renders a details block per property with markup kept as text and the Disclaimer", async () => {
    const { doc, byId } = fakeDocument();
    const markup = "<img src=x onerror=alert(1)>";
    const side = (mismatches: number, timeouts: number, mismatchDetails: unknown[], timeoutDetails: unknown[]) => ({
      casesRun: 5, mismatches, timeouts, result: "fail", mismatchDetails, timeoutDetails,
    });
    const mismatch = {
      functionName: "f", caseIndex: 2, entryPoint: "cjs", input: [],
      originalResult: { kind: "throw", name: "Error", message: markup },
      patchedResult: { kind: "throw", name: "Error", message: "b" },
    };
    const timeout = { functionName: "f", caseIndex: 3, entryPoint: "esm", reason: "per-call", side: "patched" };
    const failing = {
      ...report,
      verdict: "fail",
      disclaimer: "Random testing is evidence, not formal proof.",
      properties: [{
        name: "f", functionName: "f", casesRun: 10, mismatches: 4, timeouts: 1, result: "fail",
        entryPoints: { cjs: side(4, 0, [mismatch], []), esm: side(0, 1, [], [timeout]) },
      }],
    };
    const finished = { ...runningSnapshot, status: "finished", verdict: "fail", report: failing };
    startApp(envFor(doc, snapshotFetch(finished) as () => Promise<unknown>, "#/report/job1"));
    await flush();
    const view = byId["view-report"]!;
    const blocks = view.find((e) => e.tag === "details");
    expect(blocks).toHaveLength(1);
    const text = blocks[0]!.textContent;
    expect(text).toContain(markup);
    expect(text).toContain("Showing 1 of 4 mismatches for f. The report stores 1 of the 4 mismatches.");
    expect(text).toContain(", case 3: the patched version timed out (per call)");
    expect(view.textContent.match(/not formal proof/g)).toHaveLength(1);
  });

  it.each(["pass", "fail"])("keeps the header at Lab idle on a %s report opened at its report address", async (verdict) => {
    const { doc, byId } = fakeDocument();
    const finished = { ...runningSnapshot, status: "finished", verdict, report: { ...report, verdict } };
    startApp(envFor(doc, snapshotFetch(finished) as () => Promise<unknown>, "#/report/job1"));
    await flush();
    expect(byId["view-report"]!.textContent).toContain("Report for demo@1.0.0");
    expect(stations(byId["assembly-line"]!)).toHaveLength(0);
    expect(labState(byId["assembly-line"]!).textContent).toBe("Lab idle");
  });

  it("shows only a polite Lab idle label in the header when no job is running", async () => {
    const { doc, byId } = fakeDocument();
    startApp(envFor(doc, (() => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve([]) })) as () => Promise<unknown>, ""));
    await flush();
    const header = byId["assembly-line"]!;
    const label = labState(header);
    expect(label.textContent).toBe("Lab idle");
    expect(label.attributes["aria-live"]).toBe("polite");
    expect(stations(header)).toHaveLength(0);
    expect(header.find((e) => e.tag === "ol")[0]!.hidden).toBe(true);
  });

  it("lights the header from the polled running job while on another screen", async () => {
    const { doc, byId } = fakeDocument();
    const running = { ...runningSnapshot, package: "left-pad", steps: { ...runningSnapshot.steps, analyze: { status: "succeeded" }, test: { status: "running" } } };
    const fetchImpl = (url: string): Promise<unknown> =>
      Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve(url === "/api/jobs" ? [summary("job1", "left-pad", "running", null)] : url === "/api/jobs/job1" ? running : {}),
      });
    startApp(envFor(doc, fetchImpl as () => Promise<unknown>, ""));
    await flush();
    const header = byId["assembly-line"]!;
    expect(labState(header).textContent).toBe("Reviving left-pad: Test");
    expect(stations(header).map(statusOf)).toEqual(["Succeeded", "Running", "Pending", "Pending", "Dormant"]);
  });

  it("wraps every animation in the reduced-motion media query", () => {
    const start = css.indexOf("@media (prefers-reduced-motion: no-preference)");
    expect(start).toBeGreaterThan(-1);
    let depth = 0;
    let end = -1;
    for (let i = css.indexOf("{", start); i < css.length; i++) {
      if (css[i] === "{") depth++;
      if (css[i] === "}" && --depth === 0) {
        end = i;
        break;
      }
    }
    const outside = css.slice(0, start) + css.slice(end + 1);
    expect(outside).not.toMatch(/animation\s*:|@keyframes/);
    expect(css.slice(start, end)).toMatch(/animation\s*:/);
  });

  it("shows the five stations with their status text", async () => {
    const line = await runJob([{ type: "step", step: "analyze", status: "running" }]);
    const items = stations(line);
    expect(items.map((s) => s.find((e) => e.tag === "strong")[0]!.textContent)).toEqual([
      "Analyze",
      "Test",
      "Patch",
      "Prove",
      "Alive",
    ]);
    expect(items.map(statusOf)).toEqual(["Running", "Pending", "Pending", "Pending", "Dormant"]);
    expect(items[0]!.attributes["aria-current"]).toBe("step");
    expect(labState(line).textContent).toBe("Reviving demo: Analyze");
  });

  it("follows the real current stage of the running job", async () => {
    const line = await runJob([
      { type: "step", step: "analyze", status: "succeeded" },
      { type: "step", step: "test", status: "running" },
    ]);
    expect(labState(line).textContent).toBe("Reviving demo: Test");
    expect(stations(line).find((s) => s.attributes["aria-current"] === "step")!.find((e) => e.tag === "strong")[0]!.textContent).toBe("Test");
  });

  it.each(["pass", "fail", "inconclusive"])("returns the header to Lab idle when the run ends with %s", async (verdict) => {
    const line = await runJob([...allSucceeded, { type: "done", verdict }]);
    expect(stations(line)).toHaveLength(0);
    expect(labState(line).textContent).toBe("Lab idle");
  });

  it("returns the header to Lab idle when the run errors", async () => {
    const line = await runJob([{ type: "error", message: "boom" }]);
    expect(labState(line).textContent).toBe("Lab idle");
  });

  it("contains no emoji code point in index.html, styles.css or app.ts", () => {
    for (const source of [html, css, appSource]) {
      expect(source).not.toMatch(/\p{Extended_Pictographic}/u);
    }
  });
});

describe("parseRoute", () => {
  it("maps an empty or unknown hash to the landing page", () => {
    for (const hash of ["", "#", "#/", "#/nowhere"]) expect(parseRoute(hash)).toEqual({ view: "landing" });
  });
  it("maps the Resurrect and Scan screens and keeps the old Graveyard addresses on Resurrect", () => {
    expect(parseRoute("#/resurrect")).toEqual({ view: "resurrect" });
    expect(parseRoute("#/scan")).toEqual({ view: "scan" });
    expect(parseRoute("#/graveyard")).toEqual({ view: "resurrect" });
    expect(parseRoute("#/graveyard/new")).toEqual({ view: "resurrect" });
  });
  it("keeps the job id for progress and report", () => {
    expect(parseRoute("#/progress/a%20b")).toEqual({ view: "progress", jobId: "a b" });
    expect(parseRoute("#/report")).toEqual({ view: "report", jobId: null });
  });
});

describe("Resurrect_Form", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const setup = (hash: string, fetchImpl: (url: string, init?: { body?: string }) => Promise<unknown>) => {
    const { doc, byId } = fakeDocument();
    const hashes: string[] = [];
    const env = envFor(doc, fetchImpl as () => Promise<unknown>, hash);
    env.setHash = (h) => hashes.push(h);
    startApp(env);
    const form = byId["view-resurrect"]!.find((e) => e.tag === "form")[0]!;
    const inputs = form.find((e) => e.tag === "input");
    const submit = (): void => form.listeners["submit"]![0]!({ preventDefault: () => undefined });
    return { form, inputs, submit, hashes };
  };

  it("shows a validation message and sends no request for an empty package", async () => {
    const posts: string[] = [];
    const { form, submit } = setup("#/resurrect", (url, init) => {
      if (init?.body !== undefined) posts.push(url);
      return Promise.resolve({ ok: true });
    });
    submit();
    await flush();
    expect(form.textContent).toContain("Enter a package name");
    expect(posts).toEqual([]);
  });

  it("posts only the entered fields and opens the progress view on success", async () => {
    const bodies: string[] = [];
    const { inputs, submit, hashes } = setup("#/resurrect", (_url, init) => {
      if (init?.body === undefined) return Promise.resolve({ ok: true });
      bodies.push(init.body);
      return Promise.resolve({ ok: true, json: () => Promise.resolve({ jobId: "j 1" }) });
    });
    inputs[0]!.value = "left-pad@1.3.0";
    inputs[1]!.value = "42";
    submit();
    await flush();
    expect(bodies.map((b) => JSON.parse(b))).toEqual([{ package: "left-pad@1.3.0", seed: 42 }]);
    expect(hashes).toEqual(["#/progress/j%201"]);
  });

  it("shows the server message when the request fails", async () => {
    const { form, inputs, submit } = setup("#/resurrect", (_url, init) =>
      Promise.resolve(
        init?.body === undefined
          ? { ok: true }
          : { ok: false, status: 409, json: () => Promise.resolve({ error: "Busy." }) },
      ),
    );
    inputs[0]!.value = "left-pad";
    submit();
    await flush();
    expect(form.textContent).toContain("A resurrection is already running.");
  });

  it("fills the package field from an example chip, focuses it, clears its error and does not submit", async () => {
    const posts: string[] = [];
    const { form, inputs, submit } = setup("#/resurrect", (url, init) => {
      if (init?.body !== undefined) posts.push(url);
      return Promise.resolve({ ok: true });
    });
    const chips = form.find((e) => e.className === "example-chips")[0]!;
    expect(chips.attributes.role).toBe("group");
    expect(chips.find((e) => e.className === "example-label")[0]!.textContent).toBe("Try:");
    const buttons = chips.find((e) => e.tag === "button");
    expect(buttons.map((b) => [b.textContent, b.attributes.type, b.className])).toEqual([
      ["mkdirp", "button", "btn quiet chip"],
      ["left-pad", "button", "btn quiet chip"],
      ["is-odd", "button", "btn quiet chip"],
    ]);
    submit();
    await flush();
    const error = form.find((e) => e.id === "resurrect-package-error")[0]!;
    expect(error.textContent).toContain("Enter a package name");
    inputs[0]!.focused = false;
    for (const [i, name] of ["mkdirp", "left-pad", "is-odd"].entries()) {
      buttons[i]!.listeners.click![0]!({});
      await flush();
      expect(inputs[0]!.value).toBe(name);
    }
    expect(inputs[0]!.focused).toBe(true);
    expect(error.textContent).toBe("");
    expect(inputs[0]!.attributes["aria-invalid"]).toBe("false");
    expect(posts).toEqual([]);
  });

  it("wraps the example chips and gives them a visible focus ring", () => {
    expect(css).toMatch(/\.example-chips \{[^}]*flex-wrap: wrap;/);
    expect(css).toMatch(/:focus-visible \{[^}]*outline/);
  });

  it.each(["#/resurrect", "#/graveyard/new"])("focuses the package field on %s", (hash) => {
    const { inputs } = setup(hash, () => Promise.resolve({ ok: true }));
    expect(inputs[0]!.focused).toBe(true);
  });
});

describe("Landing page and flow screens", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const start = (hash: string): Record<string, FakeElement> => {
    const { doc, byId } = fakeDocument();
    startApp(envFor(doc, () => Promise.resolve({ ok: true }), hash));
    return byId;
  };
  const headings = (root: FakeElement): string[] => root.find((e) => e.tag === "h2").map((h) => h.textContent);
  const fileInputs = (root: FakeElement): FakeElement[] =>
    root.find((e) => (e as { type?: string }).type === "file");

  it("has no form or input in the landing markup", () => {
    const body = html.slice(html.indexOf("<body"));
    expect(body).not.toMatch(/<form|<input/);
  });

  it("renders the landing page with the hero, How it works and a closing call to action, and no form", () => {
    const byId = start("");
    const landing = byId["view-landing"]!;
    expect(landing.hidden).toBe(false);
    expect(byId.hero!.hidden).toBe(false);
    for (const id of ["view-resurrect", "view-scan", "view-progress", "view-report"]) expect(byId[id]!.hidden, id).toBe(true);
    expect(headings(landing)).toEqual(["How it works", "Raise the dead"]);
    expect(landing.find((e) => e.tag === "form" || e.tag === "input")).toEqual([]);
    const stones = landing.find((e) => e.tag === "svg" && (e.attributes.class ?? "").startsWith("gravestone"));
    expect(stones).toHaveLength(3);
    expect(linksIn(landing)).toEqual([
      ["Resurrect a package", "#/resurrect"],
      ["Scan a manifest", "#/scan"],
    ]);
  });

  it("renders the single-package flow on #/resurrect with its own heading and no manifest picker", () => {
    const byId = start("#/resurrect");
    const view = byId["view-resurrect"]!;
    expect(view.hidden).toBe(false);
    expect(byId.hero!.hidden).toBe(true);
    expect(headings(view)).toEqual(["Resurrect a package"]);
    const form = view.find((e) => e.tag === "form")[0]!;
    expect(form.find((e) => e.tag === "label").map((l) => l.textContent)).toEqual(["Package", "Seed (optional)", "Runs (optional)"]);
    expect(form.find((e) => e.attributes.type === "submit")[0]!.textContent).toBe("Resurrect");
    expect(fileInputs(view)).toEqual([]);
  });

  it("renders the manifest flow on #/scan with its own heading, a labelled file picker and no package form", () => {
    const byId = start("#/scan");
    const view = byId["view-scan"]!;
    expect(view.hidden).toBe(false);
    expect(byId.hero!.hidden).toBe(true);
    expect(headings(view)).toEqual(["Scan a manifest"]);
    expect(view.find((e) => e.tag === "form")).toEqual([]);
    const [input] = fileInputs(view);
    expect(input!.focused).toBe(true);
    const label = view.find((e) => e.tag === "label" && e.attributes.for === input!.id)[0]!;
    expect(label.textContent).toBe("Choose a manifest");
    expect(view.textContent).toContain("Dead packages");
  });
});

const hrefOf = (a: FakeElement): string => a.attributes.href ?? a.href;

const linksIn = (root: FakeElement): [string, string][] =>
  root.find((e) => e.tag === "a").map((a) => [a.textContent, hrefOf(a)]);

const summary = (jobId: string, pkg: string, status: string, verdict: string | null, totals: unknown = null) => ({
  jobId, package: pkg, status, verdict, startedAt: `2024-01-0${jobId.length}T00:00:00.000Z`, totals,
});

const historyFetch = (summaries: unknown[]) => (url: string): Promise<unknown> =>
  Promise.resolve({
    ok: true,
    status: 200,
    json: () => Promise.resolve(url === "/api/jobs" ? summaries : {}),
  });

describe("Dashboard history, job views and logs", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const open = async (hash: string, fetchImpl: (url: string) => Promise<unknown>, view: string) => {
    const { doc, byId } = fakeDocument();
    const env = envFor(doc, fetchImpl as () => Promise<unknown>, hash);
    env.EventSource = FakeEventSource as unknown as typeof EventSource;
    startApp(env);
    await flush();
    return byId[view]!;
  };

  it("shows the empty ledger message when no jobs have run", async () => {
    const view = await open("#/resurrect", historyFetch([]), "view-resurrect");
    expect(view.textContent).toContain("No jobs have run since the server started.");
    expect(view.find((e) => e.tag === "table")).toHaveLength(0);
  });

  const ledgerJobs = () => {
    const totals = { functionsCompared: 2, functionsTotal: 3, cases: 10, mismatches: 1, timeouts: 0 };
    return [
      summary("ccc", "bad", "error", null),
      summary("bb", "busy", "running", null),
      summary("a", "demo", "finished", "pass", totals),
      summary("dddd", "broken", "finished", "fail"),
      summary("eeeee", "unsure", "finished", "inconclusive"),
    ];
  };
  const NOW = Date.parse("2024-01-06T00:00:00.000Z");
  const openLedger = async (jobs: unknown[] = ledgerJobs()) => {
    vi.setSystemTime(NOW);
    return open("#/resurrect", historyFetch(jobs), "view-resurrect");
  };
  const bodyRows = (view: FakeElement): FakeElement[] => view.find((e) => e.tag === "tbody")[0]!.find((e) => e.tag === "tr");
  const cells = (row: FakeElement): FakeElement[] => row.children.filter((c) => c.tag === "td" || c.tag === "th");
  const columnOf = (view: FakeElement, column: number): FakeElement[] => bodyRows(view).map((r) => cells(r)[column]!);
  const headingTexts = (view: FakeElement): string[] => view.find((e) => /^h[1-6]$/.test(e.tag)).map((h) => h.textContent);

  it("merges the ledger and history under one Ledger heading with no separate totals block", async () => {
    const view = await openLedger();
    expect(headingTexts(view).filter((t) => t === "Ledger")).toHaveLength(1);
    expect(headingTexts(view)).not.toContain("History");
    expect(view.find((e) => e.tag === "tfoot")).toHaveLength(0);
    expect(view.find((e) => e.tag === "table")).toHaveLength(1);
    expect(view.find((e) => e.tag === "caption")[0]!.className).toBe("visually-hidden");
  });

  it("renders the ledger columns in order, newest job first, with labelled stacked cells", async () => {
    const view = await openLedger();
    const headers = view.find((e) => e.tag === "thead")[0]!.find((e) => e.tag === "th");
    expect(headers.map((h) => h.textContent)).toEqual(["Package", "Status", "Verdict", "When", "View"]);
    expect(columnOf(view, 0).map((c) => c.textContent)).toEqual(["unsure", "broken", "bad", "busy", "demo"]);
    expect(columnOf(view, 0).every((c) => c.children[0]!.className === "pkg-name")).toBe(true);
    expect(columnOf(view, 1).map((c) => c.textContent)).toEqual(["Finished", "Finished", "Error", "Running", "Finished"]);
    for (const row of bodyRows(view)) {
      expect(row.attributes.role).toBe("row");
      expect(cells(row).map((c) => c.attributes["data-label"])).toEqual(["Package", "Status", "Verdict", "When", "View"]);
      expect(cells(row).every((c) => c.attributes.role === "cell")).toBe(true);
    }
    expect(view.find((e) => e.tag === "table")[0]!.attributes.role).toBe("table");
  });

  it("shows a status-coloured badge per verdict and plain text when there is none", async () => {
    const verdicts = columnOf(await openLedger(), 2).map((c) => c.children[0]!);
    expect(verdicts.map((v) => [v.textContent, v.className])).toEqual([
      ["INCONCLUSIVE", "badge inconclusive"],
      ["FAIL", "badge fail"],
      ["None", "muted"],
      ["Not yet", "muted"],
      ["PASS", "badge pass"],
    ]);
  });

  it("shows a neutral NO PATCH NEEDED badge for an already-dual stop and keeps FAIL for other stops", async () => {
    const dual = { ...summary("ff", "uuid@9.0.1", "finished", "fail"), stoppedAt: { step: "patch", reason: "already dual", code: "already-dual" } };
    const native = { ...summary("gg", "opencv", "finished", "fail"), stoppedAt: { step: "analyze", reason: "native", code: "native-addon" } };
    const verdicts = columnOf(await openLedger([dual, native]), 2).map((c) => c.children[0]!);
    expect(verdicts.map((v) => [v.textContent, v.className]).sort()).toEqual([
      ["FAIL", "badge fail"],
      ["NO PATCH NEEDED", "badge plain"],
    ]);
  });

  it("shows relative start times with the full timestamp in title and datetime", async () => {
    const times = columnOf(await openLedger(), 3).map((c) => c.find((e) => e.tag === "time")[0]!);
    expect(times.map((t) => t.textContent)).toEqual(["1 day ago", "2 days ago", "3 days ago", "4 days ago", "5 days ago"]);
    expect(times[4]!.attributes.datetime).toBe("2024-01-01T00:00:00.000Z");
    expect(times[4]!.attributes.title).toBe("2024-01-01 00:00:00 UTC");
  });

  it("links every job to its progress and only finished jobs to a report", async () => {
    const links = columnOf(await openLedger(), 4).map((c) =>
      c.find((e) => e.tag === "a").map((a) => [a.textContent, a.attributes["aria-label"], hrefOf(a)]),
    );
    expect(links[4]).toEqual([
      ["Progress", "Progress of demo", "#/progress/a"],
      ["Report", "Report of demo", "#/report/a"],
    ]);
    expect(links[3]).toEqual([["Progress", "Progress of busy", "#/progress/bb"]]);
    expect(links[2]).toEqual([["Progress", "Progress of bad", "#/progress/ccc"]]);
  });

  it("puts one summary line above the table", async () => {
    const view = await openLedger();
    const ledger = view.find((e) => e.className === "panel ledger")[0]!;
    const summaryLine = ledger.find((e) => e.className === "ledger-summary");
    expect(summaryLine.map((s) => s.textContent)).toEqual([
      "5 jobs: 1 passed, 1 failed, 1 inconclusive, 1 error, 1 running. 10 cases compared, 1 mismatch.",
    ]);
    const order = ledger.children.map((c) => c.className || c.tag);
    expect(order.indexOf("ledger-summary")).toBeLessThan(order.findIndex((c) => c === "div"));
  });

  it("names the shelf jars by package and gives its gauges the job count as max", async () => {
    const view = await openLedger();
    const shelf = view.find((e) => e.className === "panel specimen-shelf")[0]!;
    expect(shelf.find((e) => e.tag === "a").map((a) => [a.attributes["aria-label"], hrefOf(a)])).toEqual([
      ["unsure INCONCLUSIVE", "#/report/eeeee"],
      ["broken FAIL", "#/report/dddd"],
      ["bad ERROR", "#/progress/ccc"],
      ["busy RUNNING", "#/progress/bb"],
      ["demo PASS", "#/report/a"],
    ]);
    expect(shelf.find((e) => e.className === "gauge" || e.attributes.role === "group").map((g) => g.attributes["aria-label"])).toEqual([
      "Passed: 1 of 5 jobs",
      "Failed: 1 of 5 jobs",
    ]);
  });

  it("refreshes relative times once a minute and clears the interval on navigation", async () => {
    const { doc, byId } = fakeDocument();
    vi.setSystemTime(NOW);
    let hash = "#/resurrect";
    let onHash = (): void => undefined;
    const env = envFor(doc, historyFetch([summary("a", "demo", "finished", "pass")]) as () => Promise<unknown>, hash);
    env.getHash = () => hash;
    env.onHashChange = (listener) => {
      onHash = listener;
    };
    startApp(env);
    await flush();
    const time = () => byId["view-resurrect"]!.find((e) => e.tag === "time")[0]!.textContent;
    expect(time()).toBe("5 days ago");
    const withLedgerClock = vi.getTimerCount();
    vi.advanceTimersByTime(59_000);
    vi.setSystemTime(NOW + 24 * 60 * 60 * 1000);
    vi.advanceTimersByTime(1_000);
    expect(time()).toBe("6 days ago");
    hash = "#/scan";
    onHash();
    await flush();
    expect(vi.getTimerCount()).toBe(withLedgerClock - 1);
  });

  it("reloads #/report/<id> and #/progress/<id> from the snapshot", async () => {
    const finished = { ...runningSnapshot, status: "finished", verdict: "pass", report };
    const reportView = await open("#/report/job1", snapshotFetch(finished) as () => Promise<unknown>, "view-report");
    expect(reportView.textContent).toContain("Report for demo@1.0.0");
    const progressView = await open("#/progress/job1", snapshotFetch(runningSnapshot) as () => Promise<unknown>, "view-progress");
    expect(progressView.textContent).not.toContain("Progress for job");
    expect(progressView.find((e) => e.tag === "h2").map((h) => h.textContent)).toEqual(["Reviving demo"]);
    expect(progressView.find((e) => e.className === "job-id")[0]!.textContent).toBe("job1");
  });

  it.each(["view-progress", "view-report"])("shows the unknown-job message and a Back to the ledger link in %s", async (view) => {
    const hash = view === "view-progress" ? "#/progress/nope" : "#/report/nope";
    const shown = await open(hash, snapshotFetch(null, 404) as () => Promise<unknown>, view);
    expect(shown.textContent).toContain("This job is not known to the server. Jobs are kept only until the server restarts.");
    expect(linksIn(shown)).toContainEqual(["Back to the ledger", "#/resurrect"]);
  });

  it("tells the user a running job has no report yet and links to its progress", async () => {
    const shown = await open("#/report/job1", snapshotFetch(runningSnapshot) as () => Promise<unknown>, "view-report");
    expect(shown.textContent).toContain("The report is not ready yet. The job is still running.");
    expect(linksIn(shown)).toContainEqual(["View progress", "#/progress/job1"]);
  });

  it("shows the error message of an errored job in both views", async () => {
    const errored = { ...runningSnapshot, status: "error", error: "Analyze blew up." };
    const fetchImpl = snapshotFetch(errored) as () => Promise<unknown>;
    expect((await open("#/report/job1", fetchImpl, "view-report")).textContent).toContain("Analyze blew up.");
    expect((await open("#/progress/job1", fetchImpl, "view-progress")).textContent).toContain("Analyze blew up.");
  });

  const logEvent = (level: string, step: string, message: string) => ({
    type: "log", level, step, message, at: "2024-01-01T00:00:01.000Z",
  });

  const logLinesIn = (root: FakeElement): FakeElement[] => root.find((e) => e.className === "logline");

  it("renders log lines and filters them by level", async () => {
    const { doc, byId } = fakeDocument();
    const sources: FakeEventSource[] = [];
    const env = envFor(doc, snapshotFetch(runningSnapshot) as () => Promise<unknown>, "#/progress/job1");
    env.EventSource = class extends FakeEventSource {
      constructor(url: string) {
        super(url);
        sources.push(this);
      }
    } as unknown as typeof EventSource;
    startApp(env);
    await flush();
    sources[0]!.emit("log", logEvent("info", "analyze", "starting"));
    sources[0]!.emit("log", logEvent("warn", "test", "slow"));
    const progress = byId["view-progress"]!;
    expect(logLinesIn(progress).map((l) => l.textContent)).toEqual([
      expect.stringContaining("INFO Analyze starting"),
      expect.stringContaining("WARN Test slow"),
    ]);
    expect(progress.textContent).toContain("2 of 2 lines shown");
    const warnBox = progress.find((e) => e.attributes.name === "log-level" && e.attributes.value === "warn")[0]!;
    warnBox.checked = false;
    warnBox.listeners["change"]![0]!({});
    expect(logLinesIn(progress)).toHaveLength(1);
    expect(progress.textContent).toContain("1 of 2 lines shown");
  });

  it("shows the dropped-lines text only when lines were dropped", async () => {
    const dropped = { ...runningSnapshot, logsDropped: 5 };
    const shown = await open("#/progress/job1", snapshotFetch(dropped) as () => Promise<unknown>, "view-progress");
    expect(shown.textContent).toContain("5 log lines were dropped.");
    const clean = await open("#/progress/job1", snapshotFetch(runningSnapshot) as () => Promise<unknown>, "view-progress");
    expect(clean.textContent).not.toContain("were dropped");
  });

  it("builds the DOM without innerHTML, outerHTML or insertAdjacentHTML", () => {
    expect(appSource).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML/);
  });
});

// Feature: reanimator, Dashboard states and errors
// **Validates: Requirements 14.1, 14.26, 14.27, 14.28, 14.29, 14.30, 14.31, 14.36, 14.38, 15.44, 15.45, 15.46**
describe("Dashboard states and errors", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  type Init = { body?: string };
  type Handler = (url: string, init?: Init) => Promise<unknown>;
  const okJson = (body: unknown) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });
  const failJson = (status: number, error: string) =>
    Promise.resolve({ ok: false, status, json: () => Promise.resolve({ error }) });
  const flaggedScan = {
    dependencies: [{ name: "old-lib", resolvedVersion: "1.0.0", lastPublish: "2015-01-01", status: "stale", reasons: ["stale"] }],
  };
  const openScreen = async (handler: Handler, screen: "resurrect" | "scan") => {
    const { doc, byId } = fakeDocument();
    const calls: { url: string; body?: string }[] = [];
    const env = envFor(
      doc,
      ((url: string, init?: Init) => {
        calls.push({ url, body: init?.body });
        return handler(url, init);
      }) as () => Promise<unknown>,
      `#/${screen}`,
    );
    startApp(env);
    await flush();
    return { view: byId[`view-${screen}`]!, calls };
  };
  const openResurrect = async (handler: Handler) => {
    const { view, calls } = await openScreen(handler, "resurrect");
    const form = view.find((e) => e.tag === "form")[0]!;
    const submit = (): void => form.listeners["submit"]![0]!({ preventDefault: () => undefined });
    return { view, form, submit, calls, inputs: form.find((e) => e.tag === "input") };
  };
  const openScan = async (handler: Handler) => {
    const { view, calls } = await openScreen(handler, "scan");
    const fileInput = view.find((e) => (e as { type?: string }).type === "file")[0];
    const scan = async (): Promise<void> => {
      Object.assign(fileInput!, { files: [{ name: "package.json", text: () => Promise.resolve("{}") }] });
      fileInput!.listeners["change"]![0]!({});
      await flush();
    };
    return { view, scan, calls, fileInput };
  };
  const disabledOf = (e: FakeElement): unknown => (e as unknown as { disabled?: boolean }).disabled;
  const posts = (calls: { url: string; body?: string }[]) => calls.filter((c) => c.body !== undefined);
  const hasSpinner = (root: FakeElement): boolean =>
    root.find((e) => /spinner|rotate|loader/i.test(`${e.className} ${e.attributes.class ?? ""} ${e.tag}`)).length > 0;
  const idle: Handler = () => okJson([]);

  it.each([
    ["", "", "", "Enter a package name"],
    ["github:a/b", "", "", "not an npm package name"],
    ["left-pad", "4.5", "", "Seed must be a whole number"],
    ["left-pad", "", "0", "Runs must be a whole number of at least 1"],
  ])("shows a field message and sends nothing for %j seed %j runs %j", async (spec, seed, runs, message) => {
    const { form, inputs, submit, calls } = await openResurrect(idle);
    inputs[0]!.value = spec;
    inputs[1]!.value = seed;
    inputs[2]!.value = runs;
    submit();
    await flush();
    expect(form.textContent).toContain(message);
    expect(posts(calls)).toEqual([]);
  });

  it("posts package, seed and runs when all are entered", async () => {
    const { inputs, submit, calls } = await openResurrect((_url, init) =>
      init?.body === undefined ? okJson([]) : okJson({ jobId: "j1" }),
    );
    inputs[0]!.value = " left-pad@1.3.0 ";
    inputs[1]!.value = "7";
    inputs[2]!.value = "25";
    submit();
    await flush();
    expect(posts(calls).map((c) => JSON.parse(c.body!))).toEqual([{ package: "left-pad@1.3.0", seed: 7, runs: 25 }]);
  });

  const heldStart = (scanBody: unknown = flaggedScan) => {
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const handler: Handler = (url, init) => {
      if (url === "/api/scan") return okJson(scanBody);
      if (init?.body === undefined) return okJson([]);
      return pending.then(() => failJson(500, "boom"));
    };
    return { handler, release: () => release() };
  };

  it("disables the Resurrect form while a start is in flight, ignores a second submit, and re-enables it after a failure", async () => {
    const held = heldStart();
    const { view, inputs, submit, calls } = await openResurrect(held.handler);
    inputs[0]!.value = "left-pad";
    submit();
    await flush();
    const submitButton = view.find((e) => e.attributes.type === "submit")[0]!;
    expect(disabledOf(submitButton)).toBe(true);
    expect(submitButton.textContent).toBe("Starting…");
    expect(view.textContent).toContain("Starting resurrection...");
    expect(hasSpinner(view)).toBe(false);
    submit();
    await flush();
    expect(posts(calls).filter((c) => c.url === "/api/jobs")).toHaveLength(1);
    held.release();
    await flush();
    expect(disabledOf(submitButton)).toBe(false);
    expect(submitButton.textContent).toBe("Resurrect");
    expect(view.textContent).toContain("The server could not complete the request (status 500).");
    expect(view.textContent).not.toContain("Starting resurrection...");
  });

  it("starts a job from a scanned tombstone, disabling the picker and tombstones while it starts", async () => {
    const held = heldStart();
    const { view, calls, fileInput, scan } = await openScan(held.handler);
    await scan();
    const resurrect = view.find((e) => e.tag === "button" && e.textContent === "Resurrect" && e.attributes.type === "button");
    expect(resurrect).toHaveLength(1);
    resurrect[0]!.listeners["click"]![0]!({});
    await flush();
    expect([fileInput, ...resurrect].map(disabledOf)).toEqual([true, true]);
    expect(view.textContent).toContain("Starting resurrection...");
    resurrect[0]!.listeners["click"]![0]!({});
    await flush();
    expect(posts(calls).filter((c) => c.url === "/api/jobs").map((c) => JSON.parse(c.body!))).toEqual([{ package: "old-lib@1.0.0" }]);
    held.release();
    await flush();
    expect([fileInput, ...resurrect].map(disabledOf)).toEqual([false, false]);
    expect(view.textContent).toContain("The server could not complete the request (status 500).");
  });

  it("opens the progress screen after starting a job from a tombstone", async () => {
    const { doc, byId } = fakeDocument();
    const hashes: string[] = [];
    const env = envFor(
      doc,
      ((url: string, init?: Init) =>
        url === "/api/scan" ? okJson(flaggedScan) : init?.body === undefined ? okJson([]) : okJson({ jobId: "j 1" })) as () => Promise<unknown>,
      "#/scan",
    );
    env.setHash = (h) => hashes.push(h);
    startApp(env);
    await flush();
    const view = byId["view-scan"]!;
    const input = view.find((e) => (e as { type?: string }).type === "file")[0]!;
    Object.assign(input, { files: [{ name: "package.json", text: () => Promise.resolve("{}") }] });
    input.listeners["change"]![0]!({});
    await flush();
    expect(view.textContent).toContain("package.json");
    view.find((e) => e.tag === "button" && e.textContent === "Resurrect")[0]!.listeners["click"]![0]!({});
    await flush();
    expect(hashes).toEqual(["#/progress/j%201"]);
  });

  it("shows the busy message while a scan is in flight and re-enables after a failed scan", async () => {
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { view, scan, fileInput } = await openScan((url) =>
      url === "/api/scan" ? pending.then(() => failJson(413, "big")) : okJson([]),
    );
    await scan();
    expect(view.textContent).toContain("Scanning...");
    expect(disabledOf(fileInput!)).toBe(true);
    release();
    await flush();
    expect(disabledOf(fileInput!)).toBe(false);
    expect(view.textContent).toContain("The manifest file is too large to scan.");
  });

  it("links to the running job after a 409", async () => {
    const running = [summary("run1", "busy-pkg", "running", null)];
    const { view, inputs, submit } = await openResurrect((url, init) => {
      if (init?.body !== undefined) return failJson(409, "busy");
      return url === "/api/jobs" ? okJson(running) : okJson({});
    });
    inputs[0]!.value = "left-pad";
    submit();
    await flush();
    expect(view.textContent).toContain("A resurrection is already running.");
    expect(linksIn(view)).toContainEqual(["View running job busy-pkg", "#/progress/run1"]);
  });

  it("shows the unsupported-source message next to the control", async () => {
    const { form, inputs, submit } = await openResurrect((_url, init) =>
      init?.body === undefined ? okJson([]) : failJson(400, 'Unsupported package source "x": only npm is supported in this version.'),
    );
    inputs[0]!.value = "left-pad";
    submit();
    await flush();
    expect(form.textContent).toContain("Only npm packages are supported in this version.");
  });

  it("shows the unreachable message next to the control and shows the banner", async () => {
    const { doc, byId } = fakeDocument();
    let down = false;
    const env = envFor(
      doc,
      (() => (down ? Promise.reject(new Error("down")) : okJson([]))) as () => Promise<unknown>,
      "#/resurrect",
    );
    startApp(env);
    await flush();
    const form = byId["view-resurrect"]!.find((e) => e.tag === "form")[0]!;
    form.find((e) => e.tag === "input")[0]!.value = "left-pad";
    down = true;
    form.listeners["submit"]![0]!({ preventDefault: () => undefined });
    await flush();
    expect(form.textContent).toContain("The Reanimator server is unreachable.");
    expect(byId["server-banner"]!.hidden).toBe(false);
  });

  it.each([
    ["before a scan", false, "No manifest scanned yet."],
    ["after a scan that finds nothing", true, "No dead packages were found."],
  ])("shows the empty table figure %s with no spinner", async (_name, scanned, message) => {
    const { view, scan } = await openScan((url) => (url === "/api/scan" ? okJson({ dependencies: [] }) : okJson([])));
    if (scanned) await scan();
    const block = view.find((e) => e.attributes.role === "status" && e.className === "state-block")[0]!;
    expect(block.textContent).toContain(message);
    expect(block.find((e) => e.tag === "svg")).toHaveLength(1);
    expect(hasSpinner(view)).toBe(false);
  });

  it("shows the warming figure while a job loads and the failed experiment when the load fails", async () => {
    const { doc, byId } = fakeDocument();
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    startApp(
      envFor(
        doc,
        (() => pending.then(() => failJson(500, "x"))) as () => Promise<unknown>,
        "#/progress/job1",
      ),
    );
    const view = byId["view-progress"]!;
    const loading = view.find((e) => e.attributes["aria-busy"] === "true")[0]!;
    expect(loading.textContent).toContain("Loading job...");
    expect(loading.attributes.role).toBe("status");
    expect(hasSpinner(view)).toBe(false);
    release();
    await flush();
    const failed = view.find((e) => e.attributes.role === "alert")[0]!;
    expect(failed.textContent).toContain("The server could not complete the request (status 500).");
    expect(failed.find((e) => e.tag === "svg")).toHaveLength(1);
    expect(hasSpinner(view)).toBe(false);
  });

  it("shows the Stop_Notice with the Verdict in the Report_View and the Disclaimer once, in the banner", async () => {
    const { doc, byId } = fakeDocument();
    const stopped = {
      ...report,
      verdict: "inconclusive",
      functionsCompared: 0,
      disclaimer: "Random testing is evidence, not formal proof.",
      stoppedAt: { step: "analyze", reason: "No testable exports found" },
    };
    const finished = { ...runningSnapshot, status: "finished", verdict: "inconclusive", report: stopped };
    startApp(envFor(doc, snapshotFetch(finished) as () => Promise<unknown>, "#/report/job1"));
    await flush();
    const notice = byId["view-report"]!.find((e) => e.className.includes("stop-notice"))[0]!;
    expect(notice.attributes.role).toBe("alert");
    expect(notice.textContent).toContain("No testable exports were found");
    expect(notice.textContent).toContain("Verdict: INCONCLUSIVE");
    expect(notice.textContent).not.toContain("not formal proof");
    const view = byId["view-report"]!;
    expect(view.textContent.match(/not formal proof/g)).toHaveLength(1);
    expect(view.find((e) => e.className === "verdict-banner")[0]!.textContent).toContain("Random testing is evidence, not formal proof.");
  });

  it("shows the Stop_Notice under a failed step on the Progress_View", async () => {
    const failedSnapshot = {
      ...runningSnapshot,
      steps: { ...runningSnapshot.steps, analyze: { status: "failed", reason: "package foo not found" } },
    };
    const { doc, byId } = fakeDocument();
    const env = envFor(doc, snapshotFetch(failedSnapshot) as () => Promise<unknown>, "#/progress/job1");
    env.EventSource = FakeEventSource as unknown as typeof EventSource;
    startApp(env);
    await flush();
    const notice = byId["view-progress"]!.find((e) => e.className.includes("stop-notice"))[0]!;
    expect(notice.textContent).toContain("not found in the npm registry");
  });
});

describe("Run view regions and scroll containers", () => {
  const REGION_ORDER = ["apparatus", "analyze", "test", "patch", "prove", "details"];

  const renderedReportView = async (): Promise<FakeElement> => {
    const { doc, byId } = fakeDocument();
    const finished = { ...runningSnapshot, status: "finished", verdict: "pass", report };
    startApp(envFor(doc, snapshotFetch(finished) as () => Promise<unknown>, "#/report/job1"));
    await flush();
    return byId["view-report"]!;
  };

  it("places the run view regions in the order of the design", async () => {
    const view = await renderedReportView();
    const regions = view.children
      .filter((c) => c.tag === "section" && c.className.startsWith("panel "))
      .map((c) => c.className.split(" ").filter((n) => REGION_ORDER.includes(n))[0]);
    expect(regions).toEqual(REGION_ORDER);
  });

  it("gives the log a tabindex and an aria-label", async () => {
    const { doc, byId } = fakeDocument();
    const env = envFor(doc, snapshotFetch(runningSnapshot) as () => Promise<unknown>, "#/progress/job1");
    env.EventSource = FakeEventSource as unknown as typeof EventSource;
    startApp(env);
    await flush();
    const log = byId["view-progress"]!.find((e) => e.attributes.role === "log")[0]!;
    expect(log.attributes.tabindex).toBe("0");
    expect(log.attributes["aria-label"]).toBeTruthy();
  });
});
describe("Skip link", () => {
  it("focuses main without changing the hash route", () => {
    const { doc, byId } = fakeDocument();
    byId["skip-link"] = new FakeElement("a");
    byId.main = new FakeElement("main");
    const hashes: string[] = [];
    const env = envFor(doc, (() => new Promise(() => undefined)) as () => Promise<unknown>, "#/report/job1");
    env.setHash = (h) => hashes.push(h);
    startApp(env);
    let prevented = false;
    for (const l of byId["skip-link"]!.listeners.click ?? []) l({ preventDefault: () => (prevented = true) });
    expect(prevented).toBe(true);
    expect(byId.main!.focused).toBe(true);
    expect(hashes).toEqual([]);
  });

  it("gives main a tabindex so it can take focus", () => {
    expect(html).toMatch(/<main id="main" tabindex="-1">/);
  });
});

describe("Live run section on the Progress_View", () => {
  const START = "2024-01-01T00:00:00.000Z";
  const at = (seconds: number): string => new Date(Date.parse(START) + seconds * 1000).toISOString();
  const step = (name: string, status: string, seconds: number, reason?: string) =>
    ({ type: "step", step: name, status, at: at(seconds), ...(reason === undefined ? {} : { reason }) });
  const log = (name: string, level: string, message: string, seconds: number) => ({ type: "log", step: name, level, message, at: at(seconds) });
  const done = (verdict = "pass") => ({ type: "done", verdict, reportPaths: { json: "r.json", markdown: "r.md" } });

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(Date.parse(START) + 65_000));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const openRun = async (snapshot: unknown = { ...runningSnapshot, package: "left-pad@1.3.0" }, clipboard?: AppEnv["clipboard"]) => {
    const { doc, byId } = fakeDocument();
    const sources: FakeEventSource[] = [];
    let hash = "#/progress/job1";
    let onHash: () => void = () => undefined;
    const env = envFor(doc, snapshotFetch(snapshot) as () => Promise<unknown>, hash);
    if (clipboard !== undefined) env.clipboard = clipboard;
    env.getHash = () => hash;
    env.onHashChange = (listener) => {
      onHash = listener;
    };
    env.EventSource = class extends FakeEventSource {
      constructor(url: string) {
        super(url);
        sources.push(this);
      }
    } as unknown as typeof EventSource;
    startApp(env);
    await flush();
    const view = byId["view-progress"]!;
    const live = (): FakeElement => view.find((e) => e.className === "panel live-run")[0]!;
    const card = (name: string): FakeElement =>
      live().find((e) => e.className === "stage-card")[STEPS.indexOf(name as (typeof STEPS)[number])]!;
    const emit = async (...events: { type: string }[]): Promise<void> => {
      for (const event of events) sources[0]!.emit(event.type, event);
      await flush();
    };
    const navigate = (next: string): void => {
      hash = next;
      onHash();
    };
    return { view, live, card, emit, navigate };
  };

  const textOf = (root: FakeElement, className: string): string =>
    root.find((e) => e.className === className).map((e) => e.textContent).join("|");

  it("puts the section first, titled with the package, with four stages in an ordered list", async () => {
    const { view, live } = await openRun();
    const panels = view.children.filter((c) => c.tag === "section");
    expect(panels[0]!.className).toBe("panel live-run");
    expect(live().find((e) => e.tag === "h2")[0]!.textContent).toBe("Reviving left-pad@1.3.0");
    const list = live().find((e) => e.tag === "ol" && e.className === "stage-cards")[0]!;
    expect(list.attributes["aria-label"]).toBe("Stages");
    expect(list.children.map((c) => textOf(c, "stage-name"))).toEqual(["Analyze", "Test", "Patch", "Prove"]);
  });

  it("shows waiting, active, done and failed from real events, with the matching gravestone", async () => {
    const { card, emit } = await openRun();
    expect(STEPS.map((s) => card(s).attributes["data-state"])).toEqual(["waiting", "waiting", "waiting", "waiting"]);
    await emit(step("analyze", "running", 1));
    expect(textOf(card("analyze"), "stage-state")).toBe("Active");
    expect(card("analyze").attributes["aria-current"]).toBe("step");
    expect(card("analyze").find((e) => e.tag === "svg")[0]!.attributes["data-state"]).toBe("running");
    await emit(step("analyze", "succeeded", 3), step("test", "running", 3), step("test", "succeeded", 5), step("patch", "running", 5));
    await emit(step("patch", "failed", 6, "The ESM entry point is missing export names: a, b."));
    expect(STEPS.map((s) => textOf(card(s), "stage-state"))).toEqual(["Done", "Done", "Failed", "Waiting"]);
    expect(card("patch").find((e) => e.tag === "svg")[0]!.attributes["data-state"]).toBe("failed");
    expect(card("test").find((e) => e.tag === "svg")[0]!.attributes["data-state"]).toBe("succeeded");
  });

  it("shows an already-dual Patch stop as a settled stage with an intact gravestone, not a failure", async () => {
    const { card, emit } = await openRun();
    await emit(step("analyze", "running", 1), step("analyze", "succeeded", 2), step("patch", "running", 3));
    await emit(step("patch", "failed", 4, "Package uuid is already dual."));
    expect(card("patch").attributes["data-state"]).toBe("settled");
    expect(textOf(card("patch"), "stage-state")).toBe("No patch needed");
    const stone = card("patch").find((e) => e.tag === "svg")[0]!;
    expect(stone.attributes["data-state"]).toBe("settled");
    expect(stone.find((e) => /grave-(crack|skull)/.test(String(e.attributes.class ?? "")))).toHaveLength(0);
  });

  it("describes what an active stage does and reveals its summary lines only once it succeeds", async () => {
    const { card, emit } = await openRun();
    await emit(step("analyze", "running", 1));
    expect(textOf(card("analyze"), "stage-activity")).toBe("Analyzing exports…");
    await emit(log("analyze", "info", "Acquired left-pad@1.3.0 from the npm registry.", 2));
    expect(card("analyze").find((e) => e.className === "stage-lines")).toHaveLength(0);
    expect(card("test").textContent).not.toContain("Generating");
    await emit(log("analyze", "info", "Found 1 exported function (cjs): leftPad.", 2), step("analyze", "succeeded", 2));
    const lines = card("analyze").find((e) => e.className === "stage-lines")[0]!;
    expect(lines.children.map((c) => c.textContent)).toEqual([
      "Acquired left-pad@1.3.0 from the npm registry.",
      "Found 1 exported function (cjs): leftPad.",
    ]);
    expect(card("analyze").find((e) => e.className === "stage-activity")).toHaveLength(0);
  });

  it("summarizes Prove with its determinism and verdict lines and counts the property lines", async () => {
    const { card, emit } = await openRun();
    await emit(
      step("prove", "running", 10),
      log("prove", "info", "Original determinism check: 2 of 2 functions are deterministic.", 20),
      log("prove", "info", "a: 100 cases, 0 mismatches, 0 timeouts (CJS 50/0/0, ESM 50/0/0).", 20),
      log("prove", "info", "b: 100 cases, 0 mismatches, 0 timeouts (CJS 50/0/0, ESM 50/0/0).", 20),
      log("prove", "info", "Verdict: pass. Functions compared: 2 of 2.", 20),
      step("prove", "succeeded", 20),
    );
    const lines = card("prove").find((e) => e.className === "stage-lines")[0]!;
    expect(lines.children.map((c) => c.textContent)).toEqual([
      "Original determinism check: 2 of 2 functions are deterministic.",
      "Verdict: pass. Functions compared: 2 of 2.",
      "2 property lines in the log",
    ]);
  });

  it("shows stage durations from event timestamps, ticking only while the stage runs", async () => {
    const { card, emit } = await openRun();
    expect(card("analyze").find((e) => e.className === "stage-time")).toHaveLength(0);
    await emit(step("analyze", "running", 60));
    expect(textOf(card("analyze"), "stage-time")).toBe("00:05");
    await vi.advanceTimersByTimeAsync(3000);
    expect(textOf(card("analyze"), "stage-time")).toBe("00:08");
    await emit(step("analyze", "succeeded", 72));
    expect(textOf(card("analyze"), "stage-time")).toBe("00:12");
    await vi.advanceTimersByTimeAsync(5000);
    expect(textOf(card("analyze"), "stage-time")).toBe("00:12");
  });

  it("derives the elapsed timer from startedAt, ticks each second, and freezes at the last event when done", async () => {
    const { live, emit } = await openRun();
    const value = (): FakeElement => live().find((e) => e.className === "run-elapsed-value")[0]!;
    expect(value().textContent).toBe("01:05");
    expect(value().attributes.role).toBe("timer");
    expect(value().attributes["aria-live"]).toBe("off");
    expect(textOf(live(), "run-elapsed-label")).toBe("Elapsed");
    await vi.advanceTimersByTimeAsync(2000);
    expect(value().textContent).toBe("01:07");
    await emit(step("prove", "running", 30), step("prove", "succeeded", 90), done());
    expect(value().textContent).toBe("01:30");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(value().textContent).toBe("01:30");
  });

  it("clamps a server start time in the client's future to 00:00", async () => {
    vi.setSystemTime(new Date(Date.parse(START) - 30_000));
    const { live } = await openRun();
    expect(textOf(live(), "run-elapsed-value")).toBe("00:00");
  });

  it("shows the latest log line under the apparatus with its full text in the title, not live", async () => {
    const { view, emit } = await openRun();
    const latest = (): FakeElement | undefined => view.find((e) => e.className === "latest-log")[0];
    expect(latest()).toBeUndefined();
    await emit(log("analyze", "info", "Acquired left-pad@1.3.0 from the npm registry.", 2));
    expect(latest()!.attributes.title).toBe("00:00:02 Analyze Acquired left-pad@1.3.0 from the npm registry.");
    await emit(log("test", "warn", "Generated 1 property test and 1 input generator (seed 1, 100 cases each).", 4));
    expect(latest()!.textContent).toBe("00:00:04 Test Generated 1 property test and 1 input generator (seed 1, 100 cases each).");
    expect(latest()!.attributes["aria-live"]).toBeUndefined();
    const apparatus = view.find((e) => e.className === "panel apparatus")[0]!;
    expect(apparatus.find((e) => e.className === "latest-log")).toHaveLength(1);
  });

  it("capitalizes the running stage in the apparatus sentence", async () => {
    const { view, emit } = await openRun();
    await emit(step("analyze", "succeeded", 1), step("test", "running", 1));
    expect(textOf(view, "apparatus-state")).toBe("Test is running.");
  });

  it("shows an already-dual stop as a neutral No patch needed block, with links to the report and a new resurrection", async () => {
    const reason = "The package already provides both CommonJS and ESM entry points (already dual).";
    const stopped = {
      ...report,
      verdict: "inconclusive",
      functionsCompared: 0,
      disclaimer: "Random testing is evidence, not formal proof.",
      stoppedAt: { step: "patch", reason },
    };
    const { view, live, emit } = await openRun({ ...runningSnapshot, package: "uuid@9.0.1", report: stopped });
    await emit(
      step("analyze", "running", 1),
      step("analyze", "succeeded", 2),
      step("patch", "running", 3),
      log("patch", "warn", `Patch not applied: ${reason}`, 4),
      log("patch", "error", `Stopped at patch: ${reason}`, 4),
      step("patch", "failed", 4, reason),
      done("inconclusive"),
    );
    expect(live().find((e) => e.className.startsWith("run-failure "))).toHaveLength(0);
    const block = live().find((e) => e.className.startsWith("run-stop "))[0]!;
    expect(block.className).toBe("run-stop run-no-patch stop-no-patch-applied");
    expect(block.attributes.role).toBe("status");
    expect(textOf(block, "run-failure-text")).toBe("No patch needed: the package already provides both CommonJS and ESM entry points.");
    expect(block.textContent).not.toMatch(/Failed/);
    expect(block.find((e) => (e.attributes.class ?? "").includes("state-settled"))).toHaveLength(1);
    expect(block.find((e) => /state-(skull|crack|failed)/.test(e.attributes.class ?? ""))).toHaveLength(0);
    expect(block.find((e) => e.tag === "details")).toHaveLength(0);
    expect(linksIn(block)).toEqual([
      ["View report", "#/report/job1"],
      ["Start a new resurrection", "#/resurrect"],
    ]);
    const apparatus = view.find((e) => e.tag === "svg" && String(e.attributes.class ?? "").includes("instrument-apparatus"))[0]!;
    expect(apparatus.attributes["data-state"]).toBe("settled");
    const plate = apparatus.find((e) => String(e.attributes.class ?? "").includes("nameplate-text"))[0]!;
    expect([plate.textContent, plate.attributes.class]).toEqual(["No patch needed", "nameplate-text nameplate-neutral nameplate-long"]);
    const patchTube = apparatus.find((e) => e.attributes["data-step"] === "patch")[0]!;
    expect(patchTube.attributes["data-status"]).toBe("settled");
    expect(patchTube.find((e) => /tube-(skull|crack)/.test(String(e.attributes.class ?? "")))).toHaveLength(0);
    expect(apparatus.find((e) => String(e.attributes.class ?? "").includes("apparatus-skull"))).toHaveLength(0);
  });

  it("keeps a missing-exports Patch stop as a cracked failure with a skull", async () => {
    const { live, emit } = await openRun();
    await emit(step("patch", "running", 1), step("patch", "failed", 2, "The ESM entry point is missing export names: a."));
    const block = live().find((e) => e.className.startsWith("run-failure "))[0]!;
    expect(block.attributes.role).toBe("alert");
    expect(textOf(block, "run-failure-text")).toBe("Failed at Patch: The ESM entry point is missing export names: a.");
    expect(block.find((e) => (e.attributes.class ?? "").includes("state-skull"))).toHaveLength(1);
  });

  it("uses the raw reason for a stop kind without a known message", async () => {
    const { live, emit } = await openRun();
    await emit(step("test", "running", 1), step("test", "failed", 2, "Generated tests do not compile."));
    expect(textOf(live(), "run-failure-text")).toBe("Failed at Test: Generated tests do not compile.");
    expect(linksIn(live())).toEqual([["Start a new resurrection", "#/resurrect"]]);
  });

  it("names the stage that was running when an unexpected error arrived", async () => {
    const { live, card, emit } = await openRun();
    await emit(step("analyze", "running", 1), step("analyze", "succeeded", 2), step("test", "running", 2), { type: "error", message: "EPERM: disk said no" });
    expect(textOf(live(), "run-failure-text")).toBe(`Failed during Test. ${INTERNAL_ERROR_SENTENCE}`);
    expect(textOf(live(), "tech-pre")).toBe("EPERM: disk said no");
    expect(textOf(card("test"), "stage-state")).toBe("Failed");
    expect(card("test").find((e) => e.className === "stage-time")).toHaveLength(0);
  });

  it("says the run failed when an error arrives with no stage running", async () => {
    const { live, view, emit } = await openRun();
    await emit({ type: "error", message: "Registry unreachable" });
    expect(textOf(live(), "run-failure-text")).toBe(`The run failed. ${INTERNAL_ERROR_SENTENCE}`);
    expect(textOf(live(), "tech-pre")).toBe("Registry unreachable");
    expect(textOf(view, "muted pending-note")).toContain("No data: the run failed before a report was written.");
  });

  it("says the instrument panels fill in when Prove finishes while the run is going", async () => {
    const { view, emit } = await openRun();
    await emit(step("analyze", "running", 1));
    const notes = view.find((e) => e.className === "muted pending-note").map((e) => e.textContent);
    expect(notes).toEqual(["Fills in when Prove finishes.", "Fills in when Prove finishes."]);
    expect(textOf(view, "cert-status")).toBe("Not sealed yet. Fills in when Prove finishes.");
    expect(view.textContent).not.toContain("No data yet.");
  });
  const cert = (view: FakeElement): FakeElement => view.find((e) => e.tag === "article" && e.className.split(" ").includes("cert"))[0]!;
  const certFields = (root: FakeElement): Record<string, { label: string; value: FakeElement }> =>
    Object.fromEntries(
      root.find((e) => e.className.split(" ").includes("cert-field")).map((row) => {
        const [label, value] = row.children;
        return [row.attributes["data-field"]!, { label: label!.textContent, value: value! }];
      }),
    );
  it("shows the certificate as an unsealed draft during the run: Package from the snapshot, every other field Pending", async () => {
    const { view, emit } = await openRun();
    await emit(step("analyze", "running", 1));
    const draft = cert(view);
    expect(draft.className).toBe("cert cert-draft");
    expect(draft.attributes["data-sealed"]).toBe("false");
    const heading = draft.find((e) => e.tag === "h4")[0]!;
    expect(heading.textContent).toBe("Certificate of equivalence");
    expect(draft.attributes["aria-labelledby"]).toBe(heading.id);
    expect(draft.find((e) => e.tag === "dl")).toHaveLength(1);
    const fields = certFields(draft);
    expect(Object.keys(fields)).toEqual(["package", "verdict", "coverage", "seed", "cases", "generated", "hash"]);
    expect(fields.package!.value.textContent).toBe("left-pad@1.3.0");
    expect(fields.package!.value.className).toBe("cert-value cert-mono");
    for (const key of ["verdict", "coverage", "seed", "cases", "generated", "hash"]) {
      expect(fields[key]!.value.textContent, key).toBe("Pending");
      expect(fields[key]!.value.className, key).toContain("cert-pending");
    }
    const seal = draft.find((e) => e.tag === "svg" && String(e.attributes.class).startsWith("cert-seal"))[0]!;
    expect(seal.attributes["data-tone"]).toBe("draft");
    expect(seal.find((e) => e.tag === "text").map((t) => t.textContent).join(" ")).toBe("Awaiting Prove");
    expect(draft.find((e) => e.tag === "button")).toHaveLength(0);
  });
  it("says Prove is running on the draft from the real Prove step status", async () => {
    const { view, emit } = await openRun();
    await emit(step("prove", "running", 10));
    expect(textOf(cert(view), "cert-status")).toBe("Not sealed yet. Prove is running.");
  });
  it("marks the draft fields None when the run failed before a report was written", async () => {
    const { view, emit } = await openRun();
    await emit({ type: "error", message: "Registry unreachable" });
    const fields = certFields(cert(view));
    expect(fields.verdict!.value.textContent).toBe("None");
    expect(textOf(cert(view), "cert-status")).toBe("Not sealed: the run failed before a report was written.");
  });
  it("draws one tube per stage that follows the real step status, with a mark that is not colour alone", async () => {
    const { view, emit } = await openRun();
    await emit(step("analyze", "running", 1), step("analyze", "succeeded", 2), step("test", "running", 2));
    const apparatus = view.find((e) => e.className === "panel apparatus")[0]!;
    const tubes = apparatus.find((e) => e.attributes["data-step"] !== undefined && e.tag === "g");
    expect(tubes.map((t) => [t.attributes["data-step"], t.attributes["data-status"], t.attributes["data-mark"]])).toEqual([
      ["analyze", "succeeded", "check"],
      ["test", "running", "spark"],
      ["patch", "pending", "none"],
      ["prove", "pending", "none"],
    ]);
    const desc = apparatus.find((e) => e.tag === "desc")[0]!.textContent;
    expect(desc).toContain("Stages: Analyze done, Test active, Patch waiting, Prove waiting.");
  });

  it("restores the failed stage of an errored job from the snapshot", async () => {
    const errored = {
      ...runningSnapshot,
      status: "error",
      error: "boom",
      steps: { ...runningSnapshot.steps, analyze: { status: "succeeded" }, test: { status: "running" } },
    };
    const { live } = await openRun({ ...errored, errorDetail: "Error: boom\n    at run (pipeline.js:1:1)" });
    expect(textOf(live(), "run-failure-text")).toBe(`Failed during Test. ${INTERNAL_ERROR_SENTENCE}`);
    expect(textOf(live(), "tech-pre")).toBe("Error: boom\n    at run (pipeline.js:1:1)");
  });

  const coded = (code: string, detail?: string) => ({
    type: "step",
    step: "analyze",
    status: "failed",
    reason: "plain reason",
    code,
    ...(detail === undefined ? {} : { detail }),
    at: at(2),
  });
  const techDetails = (root: FakeElement): FakeElement[] => root.find((e) => e.className === "tech-details");

  it("shows an ESM-only stop as a neutral No patch needed block without a skull", async () => {
    const { live, emit } = await openRun();
    await emit(step("analyze", "running", 1), coded("esm-only"));
    const block = live().find((e) => e.className === "run-stop run-no-patch stop-esm-only")[0]!;
    expect(block.attributes.role).toBe("status");
    expect(textOf(block, "run-failure-text")).toBe(
      "No patch needed: the package is already ESM-only; Reanimator only patches CommonJS-only packages.",
    );
    expect(block.find((e) => /state-(skull|crack)/.test(e.attributes.class ?? ""))).toHaveLength(0);
  });

  it.each([
    ["native-addon", "Failed at Analyze: This package contains native code and can't be analyzed."],
    ["load-failed", "Failed at Analyze: The package could not be loaded in the sandbox, so its exports could not be read."],
  ])("shows the cracked-experiment failure state for a %s stop", async (code, text) => {
    const { live, emit } = await openRun();
    await emit(step("analyze", "running", 1), coded(code));
    const block = live().find((e) => e.className === `run-failure failure-${code}`)[0]!;
    expect(block.attributes.role).toBe("alert");
    expect(textOf(block, "run-failure-text")).toBe(text);
    expect(block.find((e) => (e.attributes.class ?? "").includes("state-failed"))).toHaveLength(1);
    expect(block.find((e) => (e.attributes.class ?? "").includes("state-skull"))).toHaveLength(1);
    expect(techDetails(block)).toHaveLength(0);
  });

  it("keeps the raw error in collapsed technical details rendered as text, with a copy button", async () => {
    const written: string[] = [];
    const detail = "TypeError: <b>boom</b>\n    at Object.<anonymous> (C:\\pkg\\index.js:1:7)";
    const { live, emit } = await openRun(undefined, { writeText: async (t: string) => void written.push(t) });
    await emit(step("analyze", "running", 1), coded("load-failed", detail));
    const details = techDetails(live())[0]!;
    expect(details.tag).toBe("details");
    expect(details.attributes.open).toBeUndefined();
    expect(details.find((e) => e.tag === "summary")[0]!.textContent).toBe("Technical details");
    const pre = details.find((e) => e.tag === "pre")[0]!;
    expect(pre.className).toBe("tech-pre");
    expect(pre.children).toEqual([]);
    expect(pre.textContent).toBe(detail);
    expect(pre.attributes.tabindex).toBe("0");
    expect(textOf(live(), "run-failure-text")).not.toContain("TypeError");
    const copy = details.find((e) => e.tag === "button" && e.textContent === "Copy")[0]!;
    expect(copy.attributes["aria-label"]).toBe("Copy the technical details");
    copy.listeners.click![0]!({});
    await flush();
    expect(written).toEqual([detail]);
    expect(textOf(details, "copy-status")).toBe("Copied");
  });

  it("shows the internal-error sentence and the stack in technical details in the Details region", async () => {
    const { view, emit } = await openRun();
    await emit(step("test", "running", 1), { type: "error", message: "EPERM: disk said no", detail: "Error: EPERM: disk said no\n    at write (fs.js:1:1)" });
    const details = view.find((e) => e.className === "panel details")[0]!;
    const block = details.find((e) => e.className === "state-block internal-error")[0]!;
    expect(textOf(block, "state-message")).toBe(INTERNAL_ERROR_SENTENCE);
    expect(textOf(block, "tech-pre")).toBe("Error: EPERM: disk said no\n    at write (fs.js:1:1)");
  });

  it("titles the page with the resolved package once acquired and shows the job id with a copy button", async () => {
    const written: string[] = [];
    const { view, live, emit } = await openRun({ ...runningSnapshot, jobId: "job1", package: "mkdirp" }, { writeText: async (t: string) => void written.push(t) });
    const titles = (): string[] => view.find((e) => e.tag === "h2").map((h) => h.textContent);
    expect(titles()).toEqual(["Reviving mkdirp"]);
    await emit(step("analyze", "running", 1), log("analyze", "info", "Acquired mkdirp@0.5.6 from the npm registry.", 2));
    expect(titles()).toEqual(["Reviving mkdirp@0.5.6"]);
    const meta = live().find((e) => e.className === "job-meta")[0]!;
    const id = meta.find((e) => e.className === "job-id")[0]!;
    expect([id.tag, id.textContent, id.attributes.title]).toEqual(["code", "job1", "job1"]);
    expect(meta.textContent).toMatch(/^Job job1 Copy/);
    const copy = meta.find((e) => e.tag === "button")[0]!;
    expect(copy.attributes["aria-label"]).toBe("Copy the job ID: job1");
    copy.listeners.click![0]!({});
    await flush();
    expect(written).toEqual(["job1"]);
    await emit(step("analyze", "succeeded", 3), { type: "error", message: "stopped" });
    expect(titles()).toEqual(["mkdirp@0.5.6"]);
  });

  it("falls back to selecting the job id when the clipboard fails", async () => {
    const { live } = await openRun(undefined, { writeText: () => Promise.reject(new Error("denied")) });
    const meta = live().find((e) => e.className === "job-meta")[0]!;
    meta.find((e) => e.tag === "button")[0]!.listeners.click![0]!({});
    await flush();
    expect(textOf(meta, "copy-status")).toBe("Press Ctrl+C to copy");
    expect(meta.find((e) => e.className === "job-id")[0]!.focused).toBe(true);
  });

  it("clears the clock interval when navigating away and starts none for a finished job", async () => {
    const before = vi.getTimerCount();
    const { navigate } = await openRun();
    expect(vi.getTimerCount()).toBe(before + 2);
    navigate("#/resurrect");
    await flush();
    expect(vi.getTimerCount()).toBe(before + 1);
    vi.clearAllTimers();
    await openRun({ ...runningSnapshot, status: "finished", verdict: "pass", report });
    expect(vi.getTimerCount()).toBe(1);
  });

  it("stops the clock interval when the run ends", async () => {
    const before = vi.getTimerCount();
    const { emit } = await openRun();
    expect(vi.getTimerCount()).toBe(before + 2);
    await emit({ type: "error", message: "boom" });
    expect(vi.getTimerCount()).toBe(before + 1);
  });
});

describe("Report page summary, comparison table, labels and gauges", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const mismatchAt = (fn: string, entryPoint: string, caseIndex: number) => ({
    functionName: fn, caseIndex, entryPoint, input: ["a_b"],
    originalResult: { kind: "return", value: "x_y" },
    patchedResult: { kind: "throw", name: "TypeError", message: "bad_value" },
  });
  const side = (cases: number[], fn: string, entryPoint: string) => ({
    casesRun: 10, mismatches: cases.length, timeouts: 0, result: cases.length > 0 ? "fail" : "pass",
    mismatchDetails: cases.map((i) => mismatchAt(fn, entryPoint, i)), timeoutDetails: [],
  });
  const prop = (fn: string, cjs: number[], esm: number[]) => ({
    name: `${fn}: patched results equal original results`, functionName: fn, casesRun: 10,
    mismatches: cjs.length + esm.length, timeouts: 0, result: cjs.length + esm.length > 0 ? "fail" : "pass",
    entryPoints: { cjs: side(cjs, fn, "cjs"), esm: side(esm, fn, "esm") },
  });
  const failingReport = {
    ...report,
    schemaVersion: 1,
    verdict: "fail",
    stoppedAt: null,
    functionsCompared: 2,
    functionsTotal: 2,
    disclaimer: "Random testing is evidence of equivalence, not formal proof.",
    properties: [prop("odd", [0, 1, 2, 3], [0, 1]), prop("even", [], [])],
    excludedFunctions: [{ functionName: "z", reason: "Original_Version results differed between run A and run B at case index 3" }],
  };
  const stoppedReport = {
    ...report,
    schemaVersion: 1,
    verdict: "fail",
    functionsCompared: 0,
    functionsTotal: 4,
    disclaimer: "Random testing is evidence of equivalence, not formal proof.",
    stoppedAt: { step: "patch", reason: "The package already provides both CommonJS and ESM entry points (already dual)." },
  };

  const openReport = async (body: unknown): Promise<FakeElement> => {
    const { doc, byId } = fakeDocument();
    const finished = { ...runningSnapshot, status: "finished", verdict: (body as { verdict: string }).verdict, report: body };
    startApp(envFor(doc, snapshotFetch(finished) as () => Promise<unknown>, "#/report/job1"));
    await flush();
    return byId["view-report"]!;
  };
  const byClass = (root: FakeElement, name: string): FakeElement[] =>
    root.find((e) => e.className.split(" ").includes(name));
  const textWithoutTips = (e: FakeElement): string => {
    if (e.className === "term-tip") return "";
    const childText = e.children.map((c) => c.textContent).join("");
    return e.textContent.slice(0, e.textContent.length - childText.length) + e.children.map(textWithoutTips).join("");
  };

  it("puts the plain-language banner first, with per-build counts, the stamp and the method sentence", async () => {
    const view = await openReport(failingReport);
    expect(view.children[1]!.className).toBe("verdict-banner");
    const banner = byClass(view, "verdict-banner")[0]!;
    expect(byClass(banner, "verdict-line").map((l) => textWithoutTips(l))).toEqual([
      "1 of 2 functions behave identically in the original and the patched version.",
      "odd differs in 2 of 10 inputs with ESM and 4 of 10 with CJS.",
      "1 function was excluded because the original gave different results on repeated runs.",
    ]);
    expect(byClass(banner, "verdict-word")[0]!.className).toContain("verdict-fail");
    expect(byClass(banner, "verdict-method")[0]!.textContent).toBe(
      "We run the original and the patched package on the same seeded random inputs and compare the results. This is evidence, not formal proof.",
    );
    expect(view.textContent.match(/not formal proof/g)).toHaveLength(1);
  });

  it("shows up to 5 mismatches per function in Original vs Patched with real shown and total counts", async () => {
    const view = await openReport(failingReport);
    const section = byClass(view, "comparison")[0]!;
    expect(section.find((e) => e.tag === "h3")[0]!.textContent).toBe("Original vs Patched");
    expect(byClass(section, "mismatch-count")[0]!.textContent).toBe("Showing 5 of 6 mismatches for odd.");
    expect(section.find((e) => e.tag === "th").map((e) => e.textContent)).toEqual(["Input", "Original output", "Patched output", "Build"]);
    const rows = section.find((e) => e.tag === "tbody")[0]!.children;
    expect(rows).toHaveLength(5);
    expect(byClass(rows[0]!, "term-label")[0]!.textContent).toBe("CJS");
  });

  it("shows an empty state instead of a table when nothing differed or nothing was compared", async () => {
    const pass = await openReport({ ...failingReport, verdict: "pass", properties: [prop("even", [], [])], functionsCompared: 1 });
    expect(byClass(pass, "comparison")[0]!.textContent).toContain(
      "No mismatches: the original and patched versions returned the same results for every compared input.",
    );
    const stopped = await openReport(stoppedReport);
    expect(byClass(stopped, "comparison")[0]!.textContent).toContain("Nothing was compared.");
    expect(byClass(stopped, "comparison")[0]!.find((e) => e.tag === "table")).toHaveLength(0);
  });

  const valueCells = (root: FakeElement): Set<FakeElement> =>
    new Set(root.find((e) => e.tag === "table" && e.className.includes("value-table")).flatMap((t) => t.find((c) => c.tag === "td")));

  const ownText = (e: FakeElement): string => {
    const children = e.children.map((c) => c.textContent).join("");
    return e.textContent.slice(0, e.textContent.length - children.length);
  };
  const visibleText = (root: FakeElement, skip: Set<FakeElement>): string =>
    skip.has(root) || root.attributes.role === "log"
      ? ""
      : [ownText(root), ...root.children.map((c) => visibleText(c, skip))].join(" ");

  it("renders no underscore in labels, text or aria-labels outside code values", async () => {
    for (const body of [failingReport, stoppedReport]) {
      const view = await openReport(body);
      const skip = valueCells(view);
      const text = visibleText(view, skip);
      expect(text).not.toMatch(/_/);
      const labels = view.find((e) => !skip.has(e) && e.tag !== "time").flatMap((e) => [e.attributes["aria-label"] ?? "", e.attributes.title ?? ""]);
      for (const label of labels) expect(label).not.toMatch(/_/);
    }
  });

  it("shows Pass and Fail in the property table instead of raw result keys", async () => {
    const view = await openReport(failingReport);
    const table = view.find((e) => e.tag === "caption" && e.textContent === "Property comparison")[0]!;
    expect(table).toBeDefined();
    const cells = view.find((e) => e.tag === "td").map((e) => e.textContent);
    expect(cells).toContain("Fail");
    expect(cells).toContain("Pass");
    expect(cells).not.toContain("pass");
    expect(cells).not.toContain("fail");
  });

  it("binds every gauge to a real maximum and drops the Charge gauge", async () => {
    const view = await openReport(failingReport);
    const labels = view.find((e) => e.className === "gauge").map((e) => e.attributes["aria-label"]);
    expect(labels).toEqual([
      "Functions compared: 2 of 2 functions",
      "Properties passed: 1 of 2 properties",
      "Mismatches: 6 of 40 comparisons",
      "Timeout cases: 0 of 40 comparisons",
    ]);
    expect(view.textContent).not.toContain("Charge");
  });

  it("names the failing stage and reason, or the main cause, in the apparatus sentence", async () => {
    const stopped = await openReport(stoppedReport);
    expect(byClass(stopped, "apparatus-state")[0]!.textContent).toBe(
      "No patch needed: the package already provides both CommonJS and ESM entry points.",
    );
    const native = await openReport({ ...stoppedReport, stoppedAt: { step: "analyze", reason: "Native addon.", code: "native-addon" } });
    expect(byClass(native, "apparatus-state")[0]!.textContent).toBe("Stopped at Analyze: Native addon.");
    const failed = await openReport(failingReport);
    expect(byClass(failed, "apparatus-state")[0]!.textContent).toBe("Failed: 1 of 2 functions behaved differently.");
    expect(failed.textContent).not.toContain("The verdict is fail");
  });
});

describe("Revived package section", () => {
  const deliverable = {
    tarball: { file: "demo-1.0.0-reanimated.tgz", bytes: 900 },
    diff: { file: "patch.diff", bytes: 700 },
    summary: { added: ["esm/index.mjs"], modified: ["package.json"], removed: [] },
    packageRoot: "patched/node_modules/demo",
    typesCondition: true,
    downloads: { tarball: "/api/jobs/job1/package.tgz", diff: "/api/jobs/job1/patch.diff" },
  };
  const side = (result: string, mismatches: number) => ({ casesRun: 50, mismatches, timeouts: 0, result, mismatchDetails: [], timeoutDetails: [] });
  const failing = {
    ...report,
    verdict: "fail",
    stoppedAt: null,
    disclaimer: "Random testing is evidence, not formal proof.",
    properties: [{ name: "forever", functionName: "forever", casesRun: 50, mismatches: 2, timeouts: 0, result: "fail", entryPoints: { cjs: side("fail", 2), esm: side("pass", 0) } }],
  };

  async function openReport(body: Record<string, unknown>, delivered: unknown, clipboard?: AppEnv["clipboard"]): Promise<FakeElement> {
    const { doc, byId } = fakeDocument();
    const finished = { ...runningSnapshot, status: "finished", verdict: body.verdict, report: body, deliverable: delivered };
    const env = envFor(doc, snapshotFetch(finished) as () => Promise<unknown>, "#/report/job1");
    if (clipboard !== undefined) env.clipboard = clipboard;
    startApp(env);
    await flush();
    return byId["view-report"]!;
  }

  const section = (view: FakeElement): FakeElement => view.find((e) => e.className === "panel revived")[0]!;
  const copyButtonOf = (root: FakeElement): FakeElement => root.find((e) => e.tag === "button" && e.textContent === "Copy")[0]!;
  const statusOf = (root: FakeElement): FakeElement => root.find((e) => e.className === "copy-status")[0]!;

  it("renders both downloads with real names, the install command and the description, above the Evidence downloads", async () => {
    const view = await openReport({ ...report, stoppedAt: null }, deliverable);
    const revived = section(view);
    expect(revived.textContent).toContain("Revived package");
    expect(revived.textContent).toContain("Patched, no differences found on the sampled inputs");
    expect(revived.textContent).not.toMatch(/not formal proof/);
    const anchors = revived.find((e) => e.tag === "a" && e.download !== "");
    expect(anchors.map((a) => [a.textContent, hrefOf(a), a.download])).toEqual([
      ["Download patched package (.tgz)", "/api/jobs/job1/package.tgz", "demo-1.0.0-reanimated.tgz"],
      ["Download patch (.diff)", "/api/jobs/job1/patch.diff", "patch.diff"],
    ]);
    expect(revived.find((e) => e.tag === "code")[0]!.textContent).toBe("npm install ./demo-1.0.0-reanimated.tgz");
    expect(revived.textContent).toContain(
      "Added an ESM entry (esm/index.mjs) and an exports map in package.json so the package works with both require() and import.",
    );
    expect(revived.textContent).toContain("types condition");
    expect(revived.textContent).toContain("No source code was modified.");
    const labels = linksIn(view).map(([label]) => label);
    expect(labels.indexOf("Download patch (.diff)")).toBeLessThan(labels.indexOf("Download JSON"));
  });

  it("shows a native-addon stop in the banner, the meaning, the revived panel and a cracked Details block with collapsed details", async () => {
    const detail = "Error: Cannot find module 'C:\\out\\x\\build\\Release\\addon.node'\n    at Module._resolveFilename (node:internal/modules/cjs/loader:1)";
    const stoppedAt = { step: "analyze", reason: "The package contains native code (a compiled Node.js addon) and can't be analyzed.", code: "native-addon", detail };
    const view = await openReport({ ...report, verdict: "fail", functionsCompared: 0, stoppedAt, disclaimer: "Random testing is evidence of equivalence, not formal proof." }, null);
    const banner = view.find((e) => e.className === "verdict-banner")[0]!;
    expect(banner.find((e) => e.className === "verdict-line").map((l) => l.textContent)).toEqual([
      "This package contains native code and can't be analyzed.",
      "Nothing was compared.",
    ]);
    expect(banner.textContent).not.toContain("addon.node");
    expect(view.find((e) => e.className === "meaning")[0]!.textContent).toContain("needs compiled native code");
    const block = view.find((e) => e.className === "state-block stop-notice stop-native-addon")[0]!;
    expect(block.attributes.role).toBe("alert");
    expect(block.find((e) => e.className === "state-message")[0]!.textContent).toBe("This package contains native code and can't be analyzed.");
    const details = block.find((e) => e.className === "tech-details")[0]!;
    expect(details.attributes.open).toBeUndefined();
    expect(details.find((e) => e.tag === "pre")[0]!.textContent).toBe(detail);
    expect(details.find((e) => e.tag === "button" && e.textContent === "Copy")).toHaveLength(1);
  });

  it("shows an already-dual stop as a neutral NO PATCH NEEDED stamp and result, not FAIL", async () => {
    const stoppedAt = { step: "patch", reason: "The package already ships both import and require entry points; there is nothing to patch (already dual).", code: "already-dual" };
    const view = await openReport({ ...report, verdict: "fail", functionsCompared: 0, stoppedAt }, null);
    const banner = view.find((e) => e.className === "verdict-banner")[0]!;
    expect(banner.attributes["data-verdict"]).toBe("no-patch");
    const word = banner.find((e) => e.className.startsWith("verdict-word"))[0]!;
    expect([word.textContent, word.className]).toEqual(["NO PATCH NEEDED", "verdict-word verdict-no-patch"]);
    expect(banner.textContent).not.toContain("FAIL");
    const block = view.find((e) => e.className === "state-block stop-notice stop-no-patch-applied stop-settled")[0]!;
    expect(block.attributes.role).toBe("status");
    expect(block.find((e) => /state-(skull|crack)/.test(e.attributes.class ?? ""))).toHaveLength(0);
    expect(block.find((e) => e.className.startsWith("stop-verdict")).map((p) => p.textContent)).toEqual([
      "Result: NO PATCH NEEDED",
      "The JSON report records the verdict as fail, because a stopped run compares nothing.",
    ]);
    expect(view.textContent).not.toContain("Verdict: FAIL");
    const compared = view.find((e) => e.className === "gauge" && String(e.attributes["aria-label"]).startsWith("Functions compared"))[0]!;
    expect(compared.attributes["data-state"]).toBe("settled");
  });

  it("keeps the Functions compared gauge as a failure on a native-addon stop", async () => {
    const stoppedAt = { step: "analyze", reason: "native", code: "native-addon" };
    const view = await openReport({ ...report, verdict: "fail", functionsCompared: 0, functionsTotal: 3, stoppedAt }, null);
    const compared = view.find((e) => e.className === "gauge" && String(e.attributes["aria-label"]).startsWith("Functions compared"))[0]!;
    expect(compared.attributes["data-state"]).toBe("fail");
  });

  it("shows an ESM-only stop with its own message and no technical details", async () => {
    const stoppedAt = { step: "analyze", reason: "The package is already ESM-only.", code: "esm-only" };
    const view = await openReport({ ...report, verdict: "fail", functionsCompared: 0, stoppedAt, disclaimer: "Random testing is evidence of equivalence, not formal proof." }, null);
    const lines = view.find((e) => e.className === "verdict-line").map((l) => l.textContent);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^Already ESM.*-only, nothing to patch\.$/);
    expect(lines[1]).toBe("Nothing was compared.");
    const block = view.find((e) => e.className === "state-block stop-notice stop-esm-only stop-settled")[0]!;
    expect(block.find((e) => e.className === "state-message")[0]!.textContent).toBe("Already ESM-only, nothing to patch.");
    expect(block.find((e) => e.className === "tech-details")).toHaveLength(0);
  });

  it("copies the command and announces it politely", async () => {
    const written: string[] = [];
    const view = await openReport({ ...report, stoppedAt: null }, deliverable, { writeText: async (t: string) => void written.push(t) });
    const revived = section(view);
    expect(statusOf(revived).attributes["aria-live"]).toBe("polite");
    copyButtonOf(revived).listeners.click![0]!({});
    await flush();
    expect(written).toEqual(["npm install ./demo-1.0.0-reanimated.tgz"]);
    expect(statusOf(revived).textContent).toBe("Copied");
  });

  it("falls back to selecting the command when the clipboard fails", async () => {
    const view = await openReport({ ...report, stoppedAt: null }, deliverable, { writeText: () => Promise.reject(new Error("denied")) });
    const revived = section(view);
    copyButtonOf(revived).listeners.click![0]!({});
    await flush();
    expect(statusOf(revived).textContent).toBe("Press Ctrl+C to copy");
    expect(revived.find((e) => e.tag === "code")[0]!.focused).toBe(true);
  });

  it("labels a FAIL download as not verified equivalent and names the function that differed", async () => {
    const revived = section(await openReport(failing, deliverable));
    const badge = revived.find((e) => e.className.startsWith("badge"))[0]!;
    expect(badge.textContent).toBe("Patched, not verified equivalent");
    expect(badge.className).toBe("badge fail");
    const tarball = revived.find((e) => e.tag === "a" && e.download.endsWith(".tgz"))[0]!;
    expect(tarball.className).toContain("btn strong");
    expect(tarball.className).not.toContain("primary");
    expect(tarball.textContent).toContain("Patched, not verified equivalent");
    expect(tarball.attributes["aria-label"]).toBe("Download patched package (.tgz), Patched, not verified equivalent");
    expect(revived.find((e) => e.tag === "button").map((b) => b.textContent)).toContain("Go to Original vs Patched");
  });

  it("labels a run with nothing compared as not verified", async () => {
    const revived = section(await openReport({ ...report, verdict: "inconclusive", functionsCompared: 0, stoppedAt: null }, deliverable));
    expect(revived.textContent).toContain("Patched, not verified (no function was compared)");
  });

  it("explains why a stopped run has nothing to download", async () => {
    const stopped = {
      ...report,
      verdict: "fail",
      functionsCompared: 0,
      stoppedAt: { step: "patch", reason: "The package already ships both import and require entry points; there is nothing to patch (already dual)." },
    };
    const revived = section(await openReport(stopped, null));
    expect(revived.textContent).toContain("No patched package: the package already provides both CommonJS and ESM entry points, so nothing was patched.");
    expect(revived.find((e) => e.tag === "a")).toHaveLength(0);
  });

  it("shows the pack failure when the tarball is missing", async () => {
    const partial = { ...deliverable, tarball: null, downloads: { ...deliverable.downloads, tarball: null }, unavailableReason: "Packing the patched package failed: E404" };
    const revived = section(await openReport({ ...report, stoppedAt: null }, partial));
    expect(revived.textContent).toContain("Packing the patched package failed: E404");
    expect(revived.find((e) => e.tag === "code")).toHaveLength(0);
  });
});
describe("Prove certificate", () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ["setTimeout", "setInterval", "Date"] }));
  afterEach(() => vi.useRealTimers());
  const fullReport = {
    schemaVersion: 1,
    package: { name: "mkdirp", version: "0.5.6" },
    generatedAt: "2024-03-05T07:08:09.000Z",
    seed: 4242,
    seedSource: "generated",
    casesPerProperty: 100,
    verdict: "pass",
    stoppedAt: null,
    functionsTotal: 4,
    functionsCompared: 3,
    properties: [],
    excludedFunctions: [],
    excludedNote: "",
    warnings: [],
    disclaimer: "Random testing is evidence, not formal proof.",
  };
  const open = async (body: Record<string, unknown>, page: "report" | "progress", clipboard?: AppEnv["clipboard"]) => {
    const { doc, byId } = fakeDocument();
    const finished = { ...runningSnapshot, status: "finished", verdict: body.verdict, report: body, deliverable: null };
    const env = envFor(doc, snapshotFetch(finished) as () => Promise<unknown>, `#/${page}/job1`);
    env.subtle = globalThis.crypto.subtle;
    const sources: FakeEventSource[] = [];
    env.EventSource = class extends FakeEventSource {
      constructor(url: string) {
        super(url);
        sources.push(this);
      }
    } as unknown as typeof EventSource;
    if (clipboard !== undefined) env.clipboard = clipboard;
    startApp(env);
    await flush();
    sources[0]?.emit("done", { type: "done", verdict: body.verdict, at: "2024-01-01T00:00:10.000Z" });
    for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
    await flush();
    const view = byId[`view-${page}`]!;
    return view.find((e) => e.tag === "article" && e.className.split(" ").includes("cert"))[0]!;
  };
  const fields = (cert: FakeElement): Record<string, FakeElement> =>
    Object.fromEntries(cert.find((e) => e.className.split(" ").includes("cert-field")).map((row) => [row.attributes["data-field"]!, row]));
  const valueOf = (row: FakeElement): FakeElement => row.children[1]!;
  const sealOf = (cert: FakeElement): FakeElement => cert.find((e) => e.tag === "svg" && String(e.attributes.class).startsWith("cert-seal"))[0]!;
  const sha256 = async (body: unknown): Promise<string> => {
    const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(body)));
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  };

  it("renders every field from the report as HTML text, with the full hash and a Copy button", async () => {
    const writes: string[] = [];
    const cert = await open(fullReport, "report", { writeText: (t: string) => (writes.push(t), Promise.resolve()) });
    expect(cert.className).toBe("cert cert-sealed");
    expect(cert.attributes["data-verdict"]).toBe("PASS");
    const rows = fields(cert);
    expect(Object.keys(rows)).toEqual(["package", "verdict", "coverage", "seed", "cases", "generated", "hash"]);
    expect(rows.package!.children.map((c) => c.tag)).toEqual(["dt", "dd"]);
    expect(valueOf(rows.package!).textContent).toBe("mkdirp@0.5.6");
    expect(valueOf(rows.verdict!).textContent).toBe("PASS");
    expect(valueOf(rows.verdict!).className).toContain("cert-tone-pass");
    expect(valueOf(rows.coverage!).textContent).toBe("3 of 4");
    expect(valueOf(rows.seed!).textContent).toBe("4242 (generated)");
    expect(valueOf(rows.cases!).textContent).toBe("100");
    const time = valueOf(rows.generated!).find((e) => e.tag === "time")[0]!;
    expect(time.textContent).toBe("2024-03-05 07:08:09 UTC");
    expect(time.attributes.datetime).toBe("2024-03-05T07:08:09.000Z");
    const hex = await sha256(fullReport);
    expect(rows.hash!.attributes["data-hash-state"]).toBe("ready");
    expect(rows.hash!.textContent).toContain("SHA-256 of report.json (the downloaded file)");
    const code = rows.hash!.find((e) => e.tag === "code")[0]!;
    expect(code.textContent).toBe(hex);
    expect(code.attributes.tabindex).toBe("0");
    expect(rows.hash!.textContent).toContain("A hash of the report. It is not a digital signature.");
    const copy = rows.hash!.find((e) => e.tag === "button")[0]!;
    expect(copy.textContent).toBe("Copy");
    copy.listeners.click![0]!({});
    await flush();
    expect(writes).toEqual([hex]);
  });

  it("stamps the seal with the verdict in its tone and never in orange", async () => {
    for (const [verdict, tone] of [["pass", "pass"], ["fail", "fail"], ["inconclusive", "inconclusive"]] as const) {
      const seal = sealOf(await open({ ...fullReport, verdict }, "report"));
      expect(seal.attributes["data-tone"]).toBe(tone);
      expect(seal.attributes["aria-hidden"]).toBe("true");
      expect(seal.find((e) => e.tag === "text").map((t) => t.textContent)).toEqual([verdict.toUpperCase()]);
      expect(seal.find((e) => String(e.attributes.class ?? "").includes("skull")).length > 0).toBe(verdict === "fail");
    }
    expect(css).not.toMatch(/\.seal-[\w-]+[^{]*\{[^}]*var\(--accent\)/);
  });

  it("shows an already-dual stop as a field and a neutral NO PATCH NEEDED seal", async () => {
    const stopped = { ...fullReport, verdict: "fail", functionsCompared: 0, stoppedAt: { step: "patch", reason: "Package uuid is already dual" } };
    const cert = await open(stopped, "report");
    const rows = fields(cert);
    expect(valueOf(rows.stopped!).textContent).toBe("Stopped at Patch: Package uuid is already dual.");
    expect(sealOf(cert).attributes["data-tone"]).toBe("neutral");
    expect(sealOf(cert).find((e) => e.tag === "text").map((t) => t.textContent)).toEqual(["NO PATCH", "NEEDED"]);
    expect(sealOf(cert).find((e) => String(e.attributes.class ?? "").includes("skull"))).toHaveLength(0);
    expect(rows.verdict!.find((e) => e.tag === "dt")[0]!.textContent).toBe("Result");
    expect(valueOf(rows.verdict!).textContent).toBe("NO PATCH NEEDED");
  });

  it("keeps the FAIL seal for a stop that is not a no-patch case", async () => {
    const stopped = { ...fullReport, verdict: "fail", functionsCompared: 0, stoppedAt: { step: "analyze", reason: "native", code: "native-addon" } };
    const cert = await open(stopped, "report");
    expect(sealOf(cert).attributes["data-tone"]).toBe("fail");
    expect(valueOf(fields(cert).verdict!).textContent).toBe("FAIL");
  });

  it("leaves the Disclaimer off the report page certificate and keeps it on the progress page", async () => {
    const onReport = await open(fullReport, "report");
    expect(onReport.textContent).not.toMatch(/not formal proof/);
    expect(onReport.find((e) => e.className === "cert-disclaimer")).toHaveLength(0);
    const onProgress = await open(fullReport, "progress");
    expect(onProgress.find((e) => e.className === "cert-disclaimer")[0]!.textContent).toBe("Random testing is evidence, not formal proof.");
  });
});
