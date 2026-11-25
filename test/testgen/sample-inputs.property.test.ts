import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fc from "fast-check";
import type { ExportedFunctionSpec, TypeDescriptor } from "../../src/analyzer/behavior-spec.js";
import type { AcquiredPackage } from "../../src/package/package-source.js";
import { createProver } from "../../src/prover/prover.js";
import { sampleInputs } from "../../src/testgen/arbitraries.js";
import { FakeSandbox } from "../doubles/fake-sandbox.js";

const typeArb: fc.Arbitrary<TypeDescriptor> = fc.letrec<{ t: TypeDescriptor }>((tie) => ({
  t: fc.oneof(
    { depthSize: "small", maxDepth: 2 },
    fc.constantFrom<TypeDescriptor>(
      { kind: "string" },
      { kind: "number" },
      { kind: "boolean" },
      { kind: "null" },
      { kind: "unknown" },
    ),
    fc.string().map((value): TypeDescriptor => ({ kind: "literal", value })),
    tie("t").map((element): TypeDescriptor => ({ kind: "array", element })),
    fc.array(tie("t"), { maxLength: 3 }).map((members): TypeDescriptor => ({ kind: "union", members })),
    fc
      .dictionary(fc.string({ maxLength: 5 }), tie("t"), { maxKeys: 3 })
      .map((properties): TypeDescriptor => ({ kind: "object", properties })),
  ),
})).t;

const specArb: fc.Arbitrary<ExportedFunctionSpec> = fc
  .array(typeArb, { maxLength: 4 })
  .map((types) => ({
    name: "fn",
    moduleFormat: "commonjs" as const,
    parameters: types.map((type, i) => ({
      name: `p${i}`,
      slot: { type, provenance: "declared" as const },
    })),
    returnType: { type: { kind: "unknown" } as TypeDescriptor, provenance: "unknown" as const },
  }));

describe("sampleInputs", () => {
  // Feature: reanimator, Property 3: Seed determinism
  // **Validates: Requirements 6.1, 6.13**
  it("Property 3: Seed determinism (sampleInputs)", () => {
    fc.assert(
      fc.property(specArb, fc.integer(), fc.integer({ min: 0, max: 20 }), (spec, seed, runs) => {
        const first = sampleInputs(spec, seed, runs);
        const second = sampleInputs(spec, seed, runs);
        expect(first).toHaveLength(runs);
        expect(second).toEqual(first);
      }),
      { numRuns: 100 },
    );
  });
});

describe("Prover input encoding", () => {
  let root: string;
  let original: AcquiredPackage;
  let patched: AcquiredPackage;

  async function makePkg(name: string, json: object): Promise<AcquiredPackage> {
    const installRoot = path.join(root, name);
    const packageDir = path.join(installRoot, "node_modules", "pkg");
    await mkdir(packageDir, { recursive: true });
    await writeFile(path.join(packageDir, "package.json"), JSON.stringify(json));
    return { name: "pkg", version: "1.0.0", installRoot, packageDir };
  }

  beforeAll(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "reanimator-p3-"));
    original = await makePkg("orig", { name: "pkg", version: "1.0.0", main: "index.js" });
    patched = await makePkg("patched", {
      name: "pkg",
      version: "1.0.1",
      exports: { ".": { import: "./index.mjs", require: "./index.cjs" } },
    });
  });

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  // Feature: reanimator, Property 3: Seed determinism
  // **Validates: Requirements 6.1, 6.13**
  it("Property 3: Seed determinism (Prover input encoding)", async () => {
    await fc.assert(
      fc.asyncProperty(specArb, fc.integer(), fc.integer({ min: 0, max: 10 }), async (fn, seed, runs) => {
        const spec = { schemaVersion: 1 as const, package: { name: "pkg", version: "1.0.0" }, moduleFormat: "commonjs" as const, functions: [fn] };
        const input = { spec, original, patched, options: { seed, runs } };
        const sandboxA = new FakeSandbox();
        const sandboxB = new FakeSandbox();
        await createProver().prove(input, sandboxA);
        await createProver().prove(input, sandboxB);
        expect(sandboxA.calls.length).toBeGreaterThan(0);
        expect(sandboxB.calls).toEqual(sandboxA.calls);
        expect(sandboxA.calls.every((c) => c.inputs.length === runs)).toBe(true);
      }),
      { numRuns: 100 },
    );
  });
});
