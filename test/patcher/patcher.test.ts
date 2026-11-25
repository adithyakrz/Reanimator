import { describe, expect, it } from "vitest";
import { diffExportNames, generateEsmWrapper, isDualPackage, patchPackageJson } from "../../src/patcher/patcher.js";

describe("patcher pure functions", () => {
  it("detects dual packages", () => {
    expect(isDualPackage({ exports: { ".": { import: "./a.mjs", require: "./a.js" } } })).toBe(true);
    expect(isDualPackage({ exports: { import: "./a.mjs", require: "./a.js" } })).toBe(true);
    expect(isDualPackage({ exports: { ".": "./a.js" } })).toBe(false);
    expect(isDualPackage({ main: "a.js" })).toBe(false);
  });

  it("patches exports and leaves dependency fields alone", () => {
    const pkg = { name: "x", main: "./lib/i.js", dependencies: { a: "1" } };
    const out = patchPackageJson(pkg, "./lib/i.js");
    expect(out.exports).toEqual({
      ".": { import: "./esm/index.mjs", require: "./lib/i.js" },
      "./package.json": "./package.json",
      "./*": "./*",
    });
    expect(out.dependencies).toEqual({ a: "1" });
    expect(pkg).not.toHaveProperty("exports");
  });

  it("generates a wrapper handling unusual names", () => {
    const src = generateEsmWrapper(["add", "default", "class", "a-b", "m"], "../index.js");
    expect(src).toContain('require("../index.js")');
    expect(src).toContain("export const add = m.add;");
    expect(src).toContain('export { _e1 as "class" };');
    expect(src).toContain('export { _e2 as "a-b" };');
    expect(src).toContain("export default m;");
    expect(src).not.toContain("m.default");
  });

  it("diffs export names", () => {
    expect(diffExportNames(["a", "b", "c"], ["b"])).toEqual(["a", "c"]);
  });
});
