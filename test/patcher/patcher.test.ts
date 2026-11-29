import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { sandbox } from "../../src/sandbox/sandbox.js";
import { hashTree } from "../../src/patcher/tree-diff.js";
import { createPatcher, diffExportNames, generateEsmWrapper, isDualPackage, patchPackageJson } from "../../src/patcher/patcher.js";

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

  it("adds a types condition first when the package declares types", () => {
    const out = patchPackageJson({ name: "x", types: "lib/index.d.ts" }, "lib/i.js");
    const root = (out.exports as Record<string, Record<string, string>>)["."]!;
    expect(root).toEqual({ types: "./lib/index.d.ts", import: "./esm/index.mjs", require: "./lib/i.js" });
    expect(Object.keys(root)[0]).toBe("types");
  });

  it("uses typings when types is absent and normalizes the path", () => {
    const out = patchPackageJson({ name: "x", typings: ".\\index.d.ts" }, "index.js");
    expect(Object.keys((out.exports as Record<string, object>)["."]!)).toEqual(["types", "import", "require"]);
    expect((out.exports as Record<string, Record<string, string>>)["."]!.types).toBe("./index.d.ts");
  });

  it("adds no types condition when the package declares no types", () => {
    const out = patchPackageJson({ name: "x", main: "index.js" }, "index.js");
    expect((out.exports as Record<string, object>)["."]).not.toHaveProperty("types");
    expect(patchPackageJson({ name: "x", types: "" }, "index.js").exports).not.toHaveProperty([".", "types"]);
  });

  it("adds the ESM entry to a files allow-list so npm pack includes it", () => {
    expect(patchPackageJson({ name: "x", files: ["index.js"] }, "index.js").files).toEqual(["index.js", "esm/index.mjs"]);
    expect(patchPackageJson({ name: "x", files: ["index.js", "esm/index.mjs"] }, "index.js").files).toEqual(["index.js", "esm/index.mjs"]);
    expect(patchPackageJson({ name: "x" }, "index.js")).not.toHaveProperty("files");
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

  it("picks wrapper aliases that never collide with export names", () => {
    const src = generateEsmWrapper(["a-b", "_e0"], "../index.js");
    expect(src).toContain('const __e0 = m["a-b"];');
    expect(src).toContain('export { __e0 as "a-b" };');
    expect(src).toContain("export const _e0 = m._e0;");
  });

  it("leaves out names with lone surrogates", () => {
    const src = generateEsmWrapper(["ok", "bad\uD800"], "../index.js");
    expect(src).toContain("export const ok = m.ok;");
    expect(src).not.toContain("bad");
  });

  it("diffs export names", () => {
    expect(diffExportNames(["a", "b", "c"], ["b"])).toEqual(["a", "c"]);
  });
});

describe("createPatcher", () => {
  async function fixture(pkg: object, files: Record<string, string>) {
    const job = await mkdtemp(join(tmpdir(), "patch-"));
    const root = join(job, "original");
    const dir = join(root, "node_modules", "fx");
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "package.json"), JSON.stringify({ name: "fx", version: "1.0.0", ...pkg }));
    for (const [f, c] of Object.entries(files)) await writeFile(join(dir, f), c);
    return { job, original: { name: "fx", version: "1.0.0", installRoot: root, packageDir: dir } };
  }

  it("patches a CommonJS package and leaves the original untouched", async () => {
    const { job, original } = await fixture({ main: "index.js" }, { "index.js": "exports.add=(a,b)=>a+b;" });
    const before = await hashTree(original.installRoot);
    const r = await createPatcher().patch(original, job, sandbox);
    expect(r.status).toBe("patched");
    if (r.status === "patched") expect(r.summary.added).toContain("node_modules/fx/esm/index.mjs");
    expect(await hashTree(original.installRoot)).toEqual(before);
    expect(JSON.parse(await readFile(join(job, "patch-summary.json"), "utf8")).modified).toContain("node_modules/fx/package.json");
  });

  it("reports missing exports for the cjs-broken-patch fixture", async () => {
    const src = await readFile(join(__dirname, "..", "fixtures", "cjs-broken-patch", "index.js"), "utf8");
    const { job, original } = await fixture({ main: "index.js" }, { "index.js": src });
    const r = await createPatcher().patch(original, job, sandbox);
    expect(r).toEqual({ status: "failed", reason: "missing-exports", missingNames: ["broken\uD800"] });
  });

  it("returns no-patch for dual packages and unsupported-format for ESM-only", async () => {
    const dual = await fixture({ exports: { import: "./a.mjs", require: "./a.js" } }, {});
    expect(await createPatcher().patch(dual.original, dual.job, sandbox)).toEqual({ status: "no-patch", reason: "already-dual" });
    const esm = await fixture({ type: "module" }, {});
    expect(await createPatcher().patch(esm.original, esm.job, sandbox)).toMatchObject({ status: "failed", reason: "unsupported-format" });
  });
});
