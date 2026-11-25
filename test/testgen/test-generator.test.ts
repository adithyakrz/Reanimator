import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { BehaviorSpec, TypeDescriptor } from "../../src/analyzer/behavior-spec.js";
import { checkCompiles } from "../../src/testgen/compile-check.js";
import { FileTestGenerator } from "../../src/testgen/test-generator.js";

const str: TypeDescriptor = { kind: "string" };
const slot = (type: TypeDescriptor) => ({ type, provenance: "declared" as const });

const spec: BehaviorSpec = {
  schemaVersion: 1,
  package: { name: "p", version: "1.0.0" },
  moduleFormat: "commonjs",
  functions: [
    {
      name: "default",
      moduleFormat: "commonjs",
      parameters: [
        { name: "a", slot: slot(str) },
        { name: "b", slot: slot(str) },
        { name: "c", slot: slot({ kind: "unknown" }) },
      ],
      returnType: slot(str),
    },
    { name: "noArgs", moduleFormat: "commonjs", parameters: [], returnType: slot(str) },
    {
      name: "weird",
      moduleFormat: "commonjs",
      parameters: [{ name: "o", slot: slot({ kind: "object", properties: { __proto__: str } }) }],
      returnType: slot(str),
    },
  ],
};

let dir: string | undefined;
afterEach(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
  dir = undefined;
});

describe("FileTestGenerator", () => {
  it("emits one generator per distinct type, one property file per function, and compiles", async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "reanimator-gen-"));
    const out = await new FileTestGenerator().generate(spec, dir, { seed: 4242, numRuns: 7 });

    expect(out.compileDiagnostics).toEqual([]);
    expect(out.generators).toHaveLength(3);
    expect(out.propertyFiles.map((p) => p.functionName)).toEqual(["default", "noArgs", "weird"]);
    expect(out.seed).toBe(4242);

    const text = await readFile(out.propertyFiles[0].file, "utf8");
    expect(text).toContain("seed = 4242");
    expect(text).toContain("numRuns: 7");
    expect(text).toContain("sameOutcome");
  });
});

describe("checkCompiles", () => {
  it("reports file name, line and message for a broken file", async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "reanimator-bad-"));
    const file = path.join(dir, "bad.ts");
    await writeFile(file, "export const x: number = 'nope';\n", "utf8");
    const diags = checkCompiles([file]);
    expect(diags).toHaveLength(1);
    expect(diags[0].file).toContain("bad.ts");
    expect(diags[0].line).toBe(1);
    expect(diags[0].message).toContain("string");
  });
});
