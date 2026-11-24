import fc from "fast-check";
import { describe, it } from "vitest";
import { analyzeSource } from "../../src/analyzer/analyzer.js";
import type { ModuleFormat, TypedSlot } from "../../src/analyzer/behavior-spec.js";

type Prim = "string" | "number" | "boolean";
const prim = fc.constantFrom<Prim>("string", "number", "boolean");
const DEFAULT_TEXT: Record<Prim, string> = { string: "'a'", number: "1", boolean: "true" };

interface FnCase {
  source: "dts" | "js";
  /** Parameter type/default; undefined means no type information. */
  params: Array<Prim | undefined>;
  returns: Prim | undefined;
}

const fnCase: fc.Arbitrary<FnCase> = fc.record({
  source: fc.constantFrom<"dts" | "js">("dts", "js"),
  params: fc.array(fc.option(prim, { nil: undefined }), { maxLength: 4 }),
  returns: fc.option(prim, { nil: undefined }),
});

const cases = fc.array(fnCase, { minLength: 1, maxLength: 5 });
const formats = fc.constantFrom<ModuleFormat>("commonjs", "esm");

function render(cs: FnCase[]) {
  const names = cs.map((_, i) => `fn_${i}`);
  const dts: string[] = [];
  const js: string[] = [];
  cs.forEach((c, i) => {
    const name = names[i]!;
    if (c.source === "dts") {
      const ps = c.params.map((t, j) => (t ? `p${j}: ${t}` : `p${j}`)).join(", ");
      dts.push(`export declare function ${name}(${ps})${c.returns ? `: ${c.returns}` : ""};`);
    } else {
      const ps = c.params.map((t, j) => (t ? `p${j} = ${DEFAULT_TEXT[t]}` : `p${j}`)).join(", ");
      js.push(`function ${name}(${ps}) {}`);
    }
  });
  js.push(`module.exports = { ${names.join(", ")} };`);
  return { names, dts: dts.join("\n"), js: js.join("\n") };
}

function expectedParam(c: FnCase, t: Prim | undefined): TypedSlot {
  if (!t) return { type: { kind: "unknown" }, provenance: "unknown" };
  return { type: { kind: t }, provenance: c.source === "dts" ? "declared" : "inferred" };
}

describe("Property 14: behavior spec completeness", () => {
  it("lists every exported function with names, typed parameters, return type, format and provenance", () => {
    // Feature: reanimator, Property 14: Behavior spec completeness
    // **Validates: Requirements 3.3, 3.4, 3.5**
    fc.assert(
      fc.property(cases, formats, (cs, moduleFormat) => {
        const { names, dts, js } = render(cs);
        const specs = analyzeSource({
          files: [{ path: "index.js", text: js }],
          declarations: [{ path: "index.d.ts", text: dts }],
          runtimeExports: { names, functionNames: names, hasDefault: false, defaultIsFunction: false },
          moduleFormat,
        });
        if (specs.length !== names.length) return false;
        return cs.every((c, i) => {
          const s = specs[i]!;
          if (s.name !== names[i] || s.moduleFormat !== moduleFormat) return false;
          if (s.parameters.length !== c.params.length) return false;
          const paramsOk = c.params.every(
            (t, j) =>
              s.parameters[j]!.name === `p${j}` &&
              JSON.stringify(s.parameters[j]!.slot) === JSON.stringify(expectedParam(c, t)),
          );
          // Return types are only known from declarations; otherwise they are unknown.
          const expectedReturn: TypedSlot =
            c.source === "dts" && c.returns
              ? { type: { kind: c.returns }, provenance: "declared" }
              : { type: { kind: "unknown" }, provenance: "unknown" };
          return paramsOk && JSON.stringify(s.returnType) === JSON.stringify(expectedReturn);
        });
      }),
      { numRuns: 100 },
    );
  });
});
