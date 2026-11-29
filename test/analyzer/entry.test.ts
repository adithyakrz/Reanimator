import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { hasCommonJsEntry, isCjsFile, resolveCjsEntry, type EntryFields } from "../../src/analyzer/entry.js";
import { classifyForPatch, isDualPackage } from "../../src/patcher/patcher.js";

const VITE_8_4_0: EntryFields = {
  type: "module",
  exports: {
    ".": "./dist/node/index.js",
    "./client": { types: "./client.d.ts" },
    "./module-runner": "./dist/node/module-runner.js",
    "./internal": "./dist/node/internal.js",
    "./dist/client/*": "./dist/client/*",
    "./types/*": { types: "./types/*" },
    "./types/internal/*": null,
    "./package.json": "./package.json",
  },
};

describe("resolveCjsEntry", () => {
  it("uses a string exports field in a CommonJS package", () => {
    expect(resolveCjsEntry({ exports: "./lib/index.js", main: "other.js" })).toEqual({ kind: "cjs", file: "./lib/index.js", from: "exports" });
  });

  it("prefers the require condition over import, node and default", () => {
    const exportsField = { ".": { import: "./esm/index.mjs", default: "./esm/index.js", require: "./cjs/index.cjs" } };
    expect(resolveCjsEntry({ type: "module", exports: exportsField })).toEqual({ kind: "cjs", file: "./cjs/index.cjs", from: "exports" });
  });

  it("accepts a require target even with a .js extension in a type module package", () => {
    expect(resolveCjsEntry({ type: "module", exports: { require: "./dist/index.js", import: "./dist/index.mjs" } })).toMatchObject({ file: "./dist/index.js" });
  });

  it("follows nested condition objects and arrays", () => {
    const nested = { ".": { node: { import: "./a.mjs", require: "./a.cjs" }, default: "./b.mjs" } };
    expect(resolveCjsEntry({ exports: nested })).toMatchObject({ kind: "cjs", file: "./a.cjs" });
    const arrayed = { ".": [{ import: "./x.mjs" }, "./fallback.cjs"] };
    expect(resolveCjsEntry({ exports: arrayed })).toMatchObject({ kind: "cjs", file: "./fallback.cjs" });
  });

  it("uses node or default only when they point at a CommonJS file", () => {
    expect(resolveCjsEntry({ exports: { ".": { node: "./node.js", default: "./x.js" } } })).toMatchObject({ file: "./node.js" });
    expect(resolveCjsEntry({ type: "module", exports: { ".": { default: "./index.js" } } })).toEqual({ kind: "none" });
    expect(resolveCjsEntry({ type: "module", exports: { ".": { default: "./index.cjs" } } })).toMatchObject({ file: "./index.cjs" });
  });

  it("falls back to main, then index.js", () => {
    expect(resolveCjsEntry({ main: "lib/mkdirp.js" })).toEqual({ kind: "cjs", file: "lib/mkdirp.js", from: "main" });
    expect(resolveCjsEntry({ exports: { ".": { import: "./i.mjs" } }, main: "./index.js" })).toMatchObject({ file: "./index.js", from: "main" });
    expect(resolveCjsEntry({})).toEqual({ kind: "cjs", file: "index.js", from: "index" });
  });

  it("returns none for ESM-only packages, including vite@8.4.0's package.json", () => {
    expect(resolveCjsEntry(VITE_8_4_0)).toEqual({ kind: "none" });
    expect(resolveCjsEntry({ type: "module" })).toEqual({ kind: "none" });
    expect(resolveCjsEntry({ type: "module", main: "index.js" })).toEqual({ kind: "none" });
    expect(resolveCjsEntry({ main: "index.mjs" })).toEqual({ kind: "none" });
    expect(resolveCjsEntry({ exports: { ".": { import: "./index.mjs" } } })).toEqual({ kind: "none" });
  });

  it("does not use index.js when an exports root exists", () => {
    expect(resolveCjsEntry({ exports: { ".": { types: "./index.d.ts" } } })).toEqual({ kind: "none" });
  });

  it("classifies file extensions by the package type", () => {
    expect([isCjsFile("a.cjs", "module"), isCjsFile("a.mjs", "commonjs"), isCjsFile("a.js", "module"), isCjsFile("a.js", undefined)]).toEqual([
      true,
      false,
      false,
      true,
    ]);
  });
});

describe("Analyze and Patch agree on ESM-only", () => {
  const fieldsArb: fc.Arbitrary<EntryFields> = fc.record(
    {
      type: fc.constantFrom("module", "commonjs", undefined),
      main: fc.constantFrom("index.js", "index.cjs", "index.mjs", "lib/main", undefined),
      exports: fc.constantFrom(
        undefined,
        "./dist/index.js",
        { ".": { import: "./i.mjs" } },
        { ".": { require: "./r.cjs" } },
        { ".": { default: "./d.js" } },
        { ".": { node: { require: "./n.cjs" } } },
      ),
    },
    { requiredKeys: [] },
  );

  it("the Patch step reports ESM-only exactly when the entry rule finds no CommonJS entry", () => {
    fc.assert(
      fc.property(fieldsArb, (fields) => {
        const pkg = fields as Parameters<typeof classifyForPatch>[0];
        fc.pre(!isDualPackage(pkg));
        const patch = classifyForPatch(pkg);
        const esmOnlyAtPatch = patch?.status === "failed" && patch.reason === "unsupported-format" && patch.format === "esm-only";
        expect(esmOnlyAtPatch).toBe(!hasCommonJsEntry(fields));
      }),
    );
  });

  it("classifies vite@8.4.0 as ESM-only at Patch too", () => {
    expect(classifyForPatch(VITE_8_4_0 as Parameters<typeof classifyForPatch>[0])).toMatchObject({ status: "failed", format: "esm-only" });
  });
});
