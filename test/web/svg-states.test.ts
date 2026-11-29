import { describe, expect, it } from "vitest";
import type { SvgNode } from "../../src/web/components.js";
import { emptyTable, failedExperiment, warmingMachine } from "../../src/web/svg/states.js";

function walk(node: SvgNode): SvgNode[] {
  return [node, ...(node.children ?? []).flatMap(walk)];
}

const builders = [
  ["empty", emptyTable],
  ["warming", warmingMachine],
  ["failed", failedExperiment],
] as const;

describe("state figures", () => {
  it.each(builders)("%s figure has a title and a description with the message", (_name, build) => {
    const svg = build({ id: "s", message: "Nothing here yet." });
    const nodes = walk(svg);
    expect(svg.attrs?.role).toBe("img");
    expect(nodes.find((n) => n.tag === "title")?.text).toBeTruthy();
    expect(nodes.find((n) => n.tag === "desc")?.text).toBe("Nothing here yet.");
  });

  it.each(builders)("%s figure has no animation or rotation", (_name, build) => {
    const nodes = walk(build({ id: "s", message: "m" }));
    expect(nodes.some((n) => n.tag.startsWith("animate"))).toBe(false);
    expect(nodes.some((n) => JSON.stringify(n.attrs ?? {}).includes("rotate"))).toBe(false);
  });

  it("failed figure has a crack and warming figure has three glowing tubes", () => {
    const failed = walk(failedExperiment({ id: "f", message: "m" }));
    expect(failed.some((n) => n.attrs?.class === "state-crack")).toBe(true);
    const warming = walk(warmingMachine({ id: "w", message: "m" }));
    expect(warming.filter((n) => n.attrs?.class === "state-tube-glow")).toHaveLength(3);
  });
});
