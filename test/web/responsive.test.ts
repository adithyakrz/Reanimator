import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { dataTable } from "../../src/web/components.js";

const css = readFileSync(join(__dirname, "..", "..", "src", "web", "styles.css"), "utf8");

function mediaBlock(query: string): string {
  const start = css.indexOf(`@media ${query} {`);
  if (start < 0) return "";
  let depth = 0;
  for (let i = css.indexOf("{", start); i < css.length; i++) {
    if (css[i] === "{") depth++;
    if (css[i] === "}" && --depth === 0) return css.slice(start, i + 1);
  }
  return "";
}

class FakeNode {
  children: FakeNode[] = [];
  attributes: Record<string, string> = {};
  style: Record<string, string> = {};
  className = "";
  id = "";
  textContent = "";
  constructor(readonly tag: string) {}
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
}

describe("responsive stylesheet", () => {
  const mobile = mediaBlock("(max-width: 639px)");
  const tablet = mediaBlock("(min-width: 640px) and (max-width: 1023px)");
  const desktop = mediaBlock("(min-width: 1024px)");

  it("defines the mobile, tablet and desktop layouts at 640px and 1024px", () => {
    expect(mobile).not.toBe("");
    expect(tablet).not.toBe("");
    expect(desktop).not.toBe("");
    expect(tablet).toContain("repeat(2,");
    expect(desktop).toContain("repeat(3,");
  });

  it("stacks the Assembly_Line vertically below 640px", () => {
    const stations = /\.stations\s*{([^}]*)}/.exec(mobile)?.[1] ?? "";
    expect(stations).toMatch(/flex-direction:\s*column/);
  });
});

describe("scroll containers", () => {
  it("gives the data table wrapper a tabindex and an accessible name", () => {
    const doc = { createElement: (tag: string) => new FakeNode(tag) } as unknown as Document;
    const wrapper = dataTable(doc, { caption: "Properties", columns: ["a"], rows: [["1"]] }) as unknown as FakeNode;
    expect(wrapper.attributes.tabindex).toBe("0");
    const captionId = wrapper.attributes["aria-labelledby"];
    const caption = wrapper.children[0]!.children.find((c) => c.tag === "caption");
    expect(captionId).toBe(caption?.id);
    expect(caption?.textContent).toBe("Properties");
  });
});
