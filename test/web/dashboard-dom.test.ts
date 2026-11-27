import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startApp, type AppEnv } from "../../src/web/app.js";

const WEB_DIR = join(__dirname, "..", "..", "src", "web");
const html = readFileSync(join(WEB_DIR, "index.html"), "utf8");
const css = readFileSync(join(WEB_DIR, "styles.css"), "utf8");

class FakeElement {
  children: FakeElement[] = [];
  listeners: Record<string, ((e: unknown) => void)[]> = {};
  attributes: Record<string, string> = {};
  hidden = false;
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
  const ids = ["server-banner", "view-graveyard", "view-progress", "view-report"];
  const byId = Object.fromEntries(ids.map((id) => [id, new FakeElement("div")]));
  const doc = {
    getElementById: (id: string) => byId[id] ?? null,
    createElement: (tag: string) => new FakeElement(tag),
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
      Promise.resolve({ ok: true, json: () => Promise.resolve(url.endsWith("health") ? {} : report) });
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
});
