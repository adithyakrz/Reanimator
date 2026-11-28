import { describe, expect, it } from "vitest";
import type { SvgNode } from "../../src/web/components.js";
import { MAX_VISIBLE_PARTS, analyzeInstrument } from "../../src/web/svg/analyze.js";
import type { Anatomy, AnatomyPart } from "../../src/web/view-models.js";

function anatomyOf(parts: AnatomyPart[], coverage = "coverage line"): Anatomy {
  const count = (state: AnatomyPart["state"]) => parts.filter((p) => p.state === state).length;
  return {
    parts,
    total: parts.length,
    compared: count("compared"),
    excluded: count("excluded"),
    unprobed: count("unprobed"),
    coverage,
  };
}

function walk(node: SvgNode): SvgNode[] {
  return [node, ...(node.children ?? []).flatMap(walk)];
}

function find(root: SvgNode, tag: string): SvgNode[] {
  return walk(root).filter((n) => n.tag === tag);
}

function texts(root: SvgNode): string[] {
  return walk(root).flatMap((n) => (n.tag === "text" && n.text !== undefined ? [n.text] : []));
}

function partGroups(root: SvgNode): SvgNode[] {
  return walk(root).filter((n) => n.tag === "g" && String(n.attrs?.class ?? "").startsWith("part "));
}

function render(anatomy: Anatomy) {
  return analyzeInstrument({ id: "a", anatomy, status: "succeeded" });
}

describe("analyzeInstrument", () => {
  const parts: AnatomyPart[] = [
    { name: "alpha", state: "compared" },
    { name: "beta", state: "excluded", reason: "uses the network" },
    { name: "gamma", state: "unprobed" },
  ];

  it("gives each part state its own shape and text", () => {
    const groups = partGroups(render(anatomyOf(parts)));
    const [compared, excluded, unprobed] = groups;

    expect(groups.map((g) => g.attrs?.["data-state"])).toEqual(["compared", "excluded", "unprobed"]);
    expect(find(compared!, "path")).toHaveLength(1);
    expect(find(excluded!, "line")).toHaveLength(1);
    expect(find(unprobed!, "path")).toHaveLength(0);
    expect(find(unprobed!, "line")).toHaveLength(0);

    const shapeClass = (g: SvgNode) => find(g, "rect")[0]!.attrs?.class;
    expect(new Set(groups.map(shapeClass)).size).toBe(3);
    expect(find(excluded!, "rect")[0]!.attrs?.fill).toMatch(/^url\(#a-hatch\)$/);

    expect(texts(compared!)).toEqual(["compared", "alpha"]);
    expect(texts(excluded!)).toEqual(["excluded", "beta"]);
    expect(texts(unprobed!)).toEqual(["unprobed", "gamma"]);
    expect(find(excluded!, "title")[0]!.text).toBe("beta (excluded): uses the network");
  });

  it("states the counts of the given anatomy in the desc", () => {
    const svg = render(anatomyOf(parts, "1 of 3 functions compared"));
    const desc = find(svg, "desc")[0]!.text!;

    expect(desc).toContain("3 functions: 1 compared, 1 excluded, 1 unprobed.");
    expect(desc).toContain("1 of 3 functions compared");
    expect(find(svg, "title")[0]!.text).toBe("Analyze: 3 functions");
  });

  it("draws at most 24 parts and shows +N more for the rest", () => {
    const many = Array.from({ length: MAX_VISIBLE_PARTS + 6 }, (_, i): AnatomyPart => ({
      name: `fn${i}`,
      state: "unprobed",
    }));
    const svg = render(anatomyOf(many));

    expect(partGroups(svg)).toHaveLength(24);
    expect(texts(svg)).toContain("+6 more");
    expect(find(svg, "desc")[0]!.text).toContain("30 functions");
    expect(find(svg, "desc")[0]!.text).toContain("6 more parts are not drawn.");
  });

  it("shows no +N more at exactly 24 parts", () => {
    const exact = Array.from({ length: 24 }, (_, i): AnatomyPart => ({ name: `fn${i}`, state: "compared" }));
    const svg = render(anatomyOf(exact));

    expect(partGroups(svg)).toHaveLength(24);
    expect(texts(svg).some((t) => t.includes("more"))).toBe(false);
  });

  it("draws no part for an empty anatomy and says No specimen yet", () => {
    const svg = render(anatomyOf([]));

    expect(partGroups(svg)).toHaveLength(0);
    expect(texts(svg)).toContain("No specimen yet");
    expect(find(svg, "desc")[0]!.text).toContain("No specimen yet");
    expect(find(svg, "title")[0]!.text).toBe("Analyze: no specimen yet");
  });
});
