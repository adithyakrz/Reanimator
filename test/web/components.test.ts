import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { badge, button, dataTable, gauge, panel, stateChip, svgEl } from "../../src/web/components.js";

class FakeNode {
  children: FakeNode[] = [];
  attributes: Record<string, string> = {};
  style: Record<string, string> = {};
  listeners: Record<string, unknown[]> = {};
  className = "";
  id = "";
  private text = "";

  constructor(readonly tag: string, readonly ns?: string) {}

  get textContent(): string {
    return this.children.length ? this.children.map((c) => c.textContent).join("") : this.text;
  }
  set textContent(value: string) {
    this.children = [];
    this.text = value;
  }
  setAttribute(name: string, value: string): void {
    this.attributes[name] = value;
  }
  appendChild(child: FakeNode): FakeNode {
    this.children.push(child);
    return child;
  }
  append(...nodes: FakeNode[]): void {
    nodes.forEach((n) => this.appendChild(n));
  }
  addEventListener(type: string, fn: unknown): void {
    (this.listeners[type] ??= []).push(fn);
  }
  find(tag: string): FakeNode[] {
    return [...(this.tag === tag ? [this] : []), ...this.children.flatMap((c) => c.find(tag))];
  }
}

const doc = {
  createElement: (tag: string) => new FakeNode(tag),
  createElementNS: (ns: string, tag: string) => new FakeNode(tag, ns),
} as unknown as Document;

const asFake = (el: unknown): FakeNode => el as FakeNode;
const MARKUP = "<img src=x onerror=alert(1)>";

describe("component helpers", () => {
  it("set values through textContent and keep markup as text", () => {
    const b = asFake(badge(doc, MARKUP, "pass"));
    expect(b.textContent).toBe(MARKUP);
    expect(b.children).toHaveLength(0);

    const p = asFake(panel(doc, { title: MARKUP }));
    expect(p.find("h2")[0]!.textContent).toBe(MARKUP);
    expect(p.find("img")).toHaveLength(0);

    const g = asFake(gauge(doc, { label: MARKUP, value: 3, max: 10, counts: "good" }));
    expect(g.textContent).toContain(MARKUP);
    expect(g.find("img")).toHaveLength(0);

    const t = asFake(dataTable(doc, { caption: "c", columns: [MARKUP], rows: [[MARKUP]] }));
    expect(t.find("td")[0]!.textContent).toBe(MARKUP);
    expect(t.find("img")).toHaveLength(0);
  });

  it("gauge takes its state from gaugeColour", () => {
    const state = (value: number, max: number, counts: "good" | "bad") => asFake(gauge(doc, { label: "g", value, max, counts })).attributes["data-state"];
    expect(state(3, 3, "good")).toBe("pass");
    expect(state(2, 3, "good")).toBe("inconclusive");
    expect(state(1, 3, "good")).toBe("fail");
    expect(state(1, 4, "bad")).toBe("inconclusive");
    expect(state(3, 4, "bad")).toBe("fail");
    expect(state(0, 4, "bad")).toBe("pass");
    expect(state(0, 0, "good")).toBe("neutral");
  });
  it("stateChip shows the name and state word and carries the full path", () => {
    const chip = asFake(stateChip(doc, { name: "index.mjs", state: "added", title: "esm/index.mjs" }));
    expect(chip.tag).toBe("li");
    expect(chip.attributes.title).toBe("esm/index.mjs");
    expect(chip.attributes["data-state"]).toBe("added");
    expect(chip.find("span").map((s) => s.textContent)).toEqual(["index.mjs", "esm/index.mjs, ", "added"]);
  });
  it("svgEl creates namespaced elements with attributes and text", () => {
    const el = asFake(svgEl(doc, { tag: "svg", attrs: { width: 5 }, children: [{ tag: "title", text: MARKUP }] }));
    expect(el.ns).toBe("http://www.w3.org/2000/svg");
    expect(el.attributes.width).toBe("5");
    expect(el.children[0]!.ns).toBe("http://www.w3.org/2000/svg");
    expect(el.children[0]!.textContent).toBe(MARKUP);
  });

  it("buttons get the btn class and a type", () => {
    const b = asFake(button(doc, { label: "Go", onClick: () => undefined }));
    expect(b.tag).toBe("button");
    expect(b.className.split(" ")).toContain("btn");
    expect(b.attributes.type).toBe("button");
    expect(b.listeners.click).toHaveLength(1);
    expect(asFake(button(doc, { label: "x", tone: "danger" })).className).toBe("btn danger");
  });

  it("link buttons keep the btn class and the href", () => {
    const a = asFake(button(doc, { label: "Download", href: "/x.json" }));
    expect(a.tag).toBe("a");
    expect(a.className).toContain("btn");
    expect(a.attributes.href).toBe("/x.json");
  });

  it("tables get a caption and th scope", () => {
    const t = asFake(
      dataTable(doc, { caption: "Results", columns: ["A", "B"], rows: [["1", "2"]], totals: ["Total", "3"] }),
    );
    expect(t.find("caption")[0]!.textContent).toBe("Results");
    const ths = t.find("th");
    expect(ths.length).toBeGreaterThan(0);
    expect(ths.every((th) => th.attributes.scope === "col" || th.attributes.scope === "row")).toBe(true);
    expect(ths.filter((th) => th.attributes.scope === "col")).toHaveLength(2);
    expect(ths.filter((th) => th.attributes.scope === "row")[0]!.textContent).toBe("Total");
  });

  it("components.ts source has no HTML string injection APIs", () => {
    const source = readFileSync(join(__dirname, "..", "..", "src", "web", "components.ts"), "utf8");
    expect(source).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML/);
  });
});
