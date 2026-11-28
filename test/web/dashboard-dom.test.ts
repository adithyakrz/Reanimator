import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseRoute, startApp, type AppEnv } from "../../src/web/app.js";

const WEB_DIR = join(__dirname, "..", "..", "src", "web");
const html = readFileSync(join(WEB_DIR, "index.html"), "utf8");
const css = readFileSync(join(WEB_DIR, "styles.css"), "utf8");
const appSource = readFileSync(join(WEB_DIR, "app.ts"), "utf8");

class FakeElement {
  children: FakeElement[] = [];
  listeners: Record<string, ((e: unknown) => void)[]> = {};
  attributes: Record<string, string> = {};
  hidden = false;
  value = "";
  focused = false;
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
  append(...nodes: FakeElement[]): void {
    this.children.push(...nodes);
  }
  appendChild(node: FakeElement): FakeElement {
    this.children.push(node);
    return node;
  }
  replaceChildren(...nodes: FakeElement[]): void {
    this.children = nodes;
  }
  setAttribute(name: string, value: string): void {
    this.attributes[name] = value;
  }
  addEventListener(type: string, listener: (e: unknown) => void): void {
    (this.listeners[type] ??= []).push(listener);
  }
  find(predicate: (e: FakeElement) => boolean): FakeElement[] {
    return [...(predicate(this) ? [this] : []), ...this.children.flatMap((c) => c.find(predicate))];
  }
}

function fakeDocument(): { doc: Document; byId: Record<string, FakeElement> } {
  const ids = ["server-banner", "view-graveyard", "view-progress", "view-report", "assembly-line"];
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

function statusOf(station: FakeElement): string {
  return station.find((e) => e.className === "status")[0]!.textContent;
}

function runJob(events: { type: string; [key: string]: unknown }[]): FakeElement {
  const { doc, byId } = fakeDocument();
  const sources: FakeEventSource[] = [];
  const env = envFor(doc, () => Promise.resolve({ ok: true }), "#/progress/job1");
  env.EventSource = class extends FakeEventSource {
    constructor(url: string) {
      super(url);
      sources.push(this);
    }
  } as unknown as typeof EventSource;
  startApp(env);
  for (const event of events) sources[0]!.emit(event.type, event);
  return byId["assembly-line"]!;
}

const allSucceeded = STEPS.map((step) => ({ type: "step", step, status: "succeeded" }));

const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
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

  it("links to the Graveyard, Progress and Report views", () => {
    for (const hash of ["#/graveyard", "#/progress", "#/report"]) {
      expect(html).toContain(`<a href="${hash}">`);
    }
  });

  it("declares the unreachable-server banner text", () => {
    expect(html).toContain("The Reanimator server is unreachable.");
  });

  it("shows the empty Graveyard message", () => {
    const { doc, byId } = fakeDocument();
    startApp(envFor(doc, () => Promise.resolve({ ok: true }), "#/graveyard"));
    expect(byId["view-graveyard"]!.textContent).toContain("No dead packages were found.");
  });

  it("shows the banner when fetch fails", async () => {
    const { doc, byId } = fakeDocument();
    startApp(envFor(doc, () => Promise.reject(new Error("down")), "#/graveyard"));
    await flush();
    expect(byId["server-banner"]!.hidden).toBe(false);
  });

  it("hides the banner when the server is reachable", async () => {
    const { doc, byId } = fakeDocument();
    byId["server-banner"]!.hidden = true;
    startApp(envFor(doc, () => Promise.resolve({ ok: true }), "#/graveyard"));
    await flush();
    expect(byId["server-banner"]!.hidden).toBe(true);
  });

  it("renders coverage under the badge and JSON and Markdown download links", async () => {
    const { doc, byId } = fakeDocument();
    const fetchImpl = (url: string): Promise<unknown> =>
      Promise.resolve({
        ok: true,
        json: () => Promise.resolve(url.endsWith("health") ? {} : report),
        arrayBuffer: () => Promise.resolve(new TextEncoder().encode(JSON.stringify(report)).buffer),
      });
    startApp(envFor(doc, fetchImpl as () => Promise<unknown>, "#/report/job1"));
    await flush();
    const view = byId["view-report"]!;
    const classes = view.children.map((c) => c.className);
    const badge = classes.findIndex((c) => c.startsWith("verdict "));
    expect(view.children[badge + 1]!.textContent).toBe("Functions compared: 2 of 3");
    const links = view.find((e) => e.tag === "a");
    expect(links.map((l) => [l.textContent, l.href])).toEqual([
      ["Download JSON", "/api/jobs/job1/report.json"],
      ["Download Markdown", "/api/jobs/job1/report.md"],
    ]);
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

  it("shows the five stations with their status text", () => {
    const line = runJob([{ type: "step", step: "analyze", status: "running" }]);
    const items = stations(line);
    expect(items.map((s) => s.find((e) => e.tag === "strong")[0]!.textContent)).toEqual([
      "Analyze",
      "Test",
      "Patch",
      "Prove",
      "Alive",
    ]);
    expect(items.map(statusOf)).toEqual(["running", "pending", "pending", "pending", "Dormant"]);
    expect(items[0]!.attributes["aria-current"]).toBe("step");
  });

  it.each([
    ["pass", "lit", "Alive"],
    ["fail", "cracked", "Failed"],
    ["inconclusive", "sputtering", "Inconclusive"],
  ])("sets the Alive_Station for a %s report", (verdict, lamp, text) => {
    const line = runJob([...allSucceeded, { type: "done", verdict }]);
    const alive = stations(line)[4]!;
    expect(alive.attributes["data-lamp"]).toBe(lamp);
    expect(statusOf(alive)).toBe(text);
  });

  it("contains no emoji code point in index.html, styles.css or app.ts", () => {
    for (const source of [html, css, appSource]) {
      expect(source).not.toMatch(/\p{Extended_Pictographic}/u);
    }
  });
});

describe("parseRoute", () => {
  it("maps the graveyard routes and sets focusForm only for #/graveyard/new", () => {
    expect(parseRoute("#/graveyard")).toEqual({ view: "graveyard", focusForm: false });
    expect(parseRoute("")).toEqual({ view: "graveyard", focusForm: false });
    expect(parseRoute("#/graveyard/new")).toEqual({ view: "graveyard", focusForm: true });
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
    const form = byId["view-graveyard"]!.find((e) => e.tag === "form")[0]!;
    const inputs = form.find((e) => e.tag === "input");
    const submit = (): void => form.listeners["submit"]![0]!({ preventDefault: () => undefined });
    return { form, inputs, submit, hashes };
  };

  it("shows a validation message and sends no request for an empty package", async () => {
    const posts: string[] = [];
    const { form, submit } = setup("#/graveyard", (url, init) => {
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
    const { inputs, submit, hashes } = setup("#/graveyard", (_url, init) => {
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
    const { form, inputs, submit } = setup("#/graveyard", (_url, init) =>
      Promise.resolve(
        init?.body === undefined
          ? { ok: true }
          : { ok: false, status: 409, json: () => Promise.resolve({ error: "Busy." }) },
      ),
    );
    inputs[0]!.value = "left-pad";
    submit();
    await flush();
    expect(form.textContent).toContain("Busy.");
  });

  it("focuses the package field on #/graveyard/new", () => {
    const { inputs } = setup("#/graveyard/new", () => Promise.resolve({ ok: true }));
    expect(inputs[0]!.focused).toBe(true);
  });
});