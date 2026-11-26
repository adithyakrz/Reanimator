import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { BehaviorSpec, TypeDescriptor } from "../../src/analyzer/behavior-spec.js";
import { checkCompiles } from "../../src/testgen/compile-check.js";
import { FileTestGenerator } from "../../src/testgen/test-generator.js";
import type { GeneratedArtifacts } from "../../src/testgen/test-generator.js";

// Each test does a full in-process TypeScript compile (~1-3 s normally, slower under parallel load).
const COMPILE_TIMEOUT_MS = 30_000;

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

let sharedDir: string;
let out: GeneratedArtifacts;
beforeAll(async () => {
  sharedDir = await mkdtemp(path.join(os.tmpdir(), "reanimator-shared-"));
  out = await new FileTestGenerator().generate(spec, sharedDir, { seed: 99, numRuns: 5 });
}, COMPILE_TIMEOUT_MS);
afterAll(async () => {
  if (sharedDir) await rm(sharedDir, { recursive: true, force: true });
});
describe("FileTestGenerator", () => {
  it("emits one generator per distinct type, one property file per function, and compiles", async () => {

    expect(out.compileDiagnostics).toEqual([]);
    expect(out.generators).toHaveLength(3);
    expect(out.propertyFiles.map((p) => p.functionName)).toEqual(["default", "noArgs", "weird"]);
    expect(out.seed).toBe(99);

    const text = await readFile(out.propertyFiles[0].file, "utf8");
    expect(text).toContain("seed = 99");
    expect(text).toContain("numRuns: 5");
    expect(text).toContain("sameOutcome");
  });
});

describe("generated property file content (Req 4.5)", () => {
  it("contains only the repeatability assertion and the supplied seed", async () => {
    expect(path.basename(out.propertyFiles[0].file)).toBe("default.property.ts");
    const text = await readFile(out.propertyFiles[0].file, "utf8");

    expect(text).toContain("export const seed = 99;");
    expect(text.match(/fc\.assert\(/g)).toHaveLength(1);
    expect(text.match(/fc\.asyncProperty\(/g)).toHaveLength(1);
    // Same input is called twice and compared with sameOutcome; no other expectation exists.
    expect(text.match(/await call\(input\)/g)).toHaveLength(2);
    expect(text).toContain("return sameOutcome(first, second);");
    expect(text).not.toMatch(/expect\(|assert\.|toEqual|toBe\(|describe\(|\bit\(/);
    expect(text).toContain("{ seed, numRuns: 5 }");
  });

  it("uses the same seed in every property file", async () => {
    for (const p of out.propertyFiles) {
      expect(await readFile(p.file, "utf8")).toContain("export const seed = 99;");
    }
  });
});

describe("broken generated file (Req 4.6)", () => {
  it("reports the file name and compiler message after a generated file is corrupted", async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "reanimator-broken-"));
    const broken = await new FileTestGenerator().generate(spec, dir, { seed: 1 });
    expect(broken.compileDiagnostics).toEqual([]);

    const target = broken.propertyFiles[1].file;
    const text = await readFile(target, "utf8");
    await writeFile(target, text + "\nexport const broken: number = 'nope';\n", "utf8");

    const diags = checkCompiles([broken.generatorsFile, ...broken.propertyFiles.map((p) => p.file)]);
    expect(diags.length).toBeGreaterThan(0);
    const d = diags.find((x) => x.file.endsWith("noArgs.property.ts"));
    expect(d).toBeDefined();
    expect(d!.message.length).toBeGreaterThan(0);
    expect(d!.message).toContain("string");
    expect(d!.line).toBeGreaterThan(0);
  }, COMPILE_TIMEOUT_MS);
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
  }, COMPILE_TIMEOUT_MS);
});
