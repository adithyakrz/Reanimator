import { describe, expect, it } from "vitest";
import { analyzeSource } from "../../src/analyzer/analyzer.js";

const listing = (functionNames: string[], defaultIsFunction = false) => ({
  names: functionNames,
  functionNames,
  hasDefault: defaultIsFunction,
  defaultIsFunction,
});

describe("analyzeSource", () => {
  it("maps declared types from declarations", () => {
    const specs = analyzeSource({
      files: [],
      declarations: [
        { path: "index.d.ts", text: "export declare function f(a: string, b?: number | null, c: string[]): boolean;" },
      ],
      runtimeExports: listing(["f"]),
    });
    expect(specs[0]!.parameters.map((p) => p.slot)).toEqual([
      { type: { kind: "string" }, provenance: "declared" },
      { type: { kind: "union", members: [{ kind: "number" }, { kind: "null" }] }, provenance: "declared" },
      { type: { kind: "array", element: { kind: "string" } }, provenance: "declared" },
    ]);
    expect(specs[0]!.returnType).toEqual({ type: { kind: "boolean" }, provenance: "declared" });
  });

  it("infers from defaults and JSDoc, otherwise unknown", () => {
    const specs = analyzeSource({
      files: [
        {
          path: "index.js",
          text: [
            "/** @param {number} y @returns {string} */",
            "function g(x = 'a', y, z) {}",
            "module.exports = { g };",
          ].join("\n"),
        },
      ],
      declarations: [],
      runtimeExports: listing(["g"]),
    });
    const [x, y, z] = specs[0]!.parameters.map((p) => p.slot);
    expect(x).toEqual({ type: { kind: "string" }, provenance: "inferred" });
    expect(y!.provenance).toBe("inferred");
    expect(z).toEqual({ type: { kind: "unknown" }, provenance: "unknown" });
  });

  it("handles a function module (module.exports = fn)", () => {
    const specs = analyzeSource({
      files: [{ path: "index.js", text: "module.exports = function (n = 1) { return n; };" }],
      declarations: [],
      runtimeExports: listing([], true),
    });
    expect(specs.map((s) => s.name)).toEqual(["default"]);
    expect(specs[0]!.parameters[0]!.slot.type).toEqual({ kind: "number" });
  });

  it("returns no specs when there are no runtime functions", () => {
    expect(analyzeSource({ files: [], declarations: [], runtimeExports: listing([]) })).toEqual([]);
  });
});
