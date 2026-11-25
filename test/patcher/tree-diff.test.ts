import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { diffTrees, hashTree } from "../../src/patcher/tree-diff.js";

describe("diffTrees", () => {
  it("classifies added, modified, removed with sorted output", () => {
    const s = diffTrees({ a: "1", b: "2", c: "3" }, { b: "2", c: "x", z: "9", d: "4" });
    expect(s).toEqual({ added: ["d", "z"], modified: ["c"], removed: ["a"] });
  });
});

describe("hashTree", () => {
  it("hashes nested files with forward-slash paths", async () => {
    const dir = await mkdtemp(join(tmpdir(), "tree-"));
    try {
      await mkdir(join(dir, "node_modules", "x"), { recursive: true });
      await writeFile(join(dir, "a.txt"), "hi");
      await writeFile(join(dir, "node_modules", "x", "i.js"), "1");
      const h = await hashTree(dir);
      expect(Object.keys(h).sort()).toEqual(["a.txt", "node_modules/x/i.js"]);
      expect(h["a.txt"]).toBe("8f434346648f6b96df89dda901c5176b10a6d83961dd3c1ac88b59b2dc327aa4");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
