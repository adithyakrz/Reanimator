import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fc from "fast-check";
import type { ExportedFunctionSpec, TypeDescriptor } from "../../src/analyzer/behavior-spec.js";
import type { AcquiredPackage } from "../../src/package/package-source.js";
import { createProver } from "../../src/prover/prover.js";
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
    fc
      .dictionary(fc.string({ maxLength: 5 }), tie("t"), { maxKeys: 3 })
      .map((properties): TypeDescriptor => ({ kind: "object", properties })),
  ),
})).t;

const fnArb = (name: string): fc.Arbitrary<ExportedFunctionSpec> =>
  fc.array(typeArb, { maxLength: 4 }).map((types) => ({
    name,
    moduleFormat: "commonjs" as const,
    parameters: types.map((type, i) => ({ name: `p${i}`, slot: { type, provenance: "declared" as const } })),
    returnType: { type: { kind: "unknown" } as TypeDescriptor, provenance: "unknown" as const },
  }));

const fnsArb = fc
  .tuple(fnArb("f0"), fnArb("f1"), fnArb("f2"))
  .chain((all) => fc.integer({ min: 1, max: 3 }).map((n) => all.slice(0, n)));

describe("Prover identical inputs", () => {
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
    root = await mkdtemp(path.join(os.tmpdir(), "reanimator-p5-"));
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

  // Feature: reanimator, Property 5: Identical inputs across all executions
  // **Validates: Requirements 6.4, 6.5, 6.9**
  it("Property 5: Identical inputs across all executions", async () => {
    await fc.assert(
      fc.asyncProperty(fnsArb, fc.integer(), fc.integer({ min: 1, max: 10 }), async (functions, seed, runs) => {
        const spec = {
          schemaVersion: 1 as const,
          package: { name: "pkg", version: "1.0.0" },
          moduleFormat: "commonjs" as const,
          functions,
        };
        const sandbox = new FakeSandbox();
        const result = await createProver().prove({ spec, original, patched, options: { seed, runs } }, sandbox);
        expect(result.excludedFunctions).toHaveLength(0);

        for (const fn of functions) {
          const calls = sandbox.calls.filter((c) => c.fnName === fn.name);
          // original run A, original run B, patched CJS, patched ESM
          expect(calls).toHaveLength(4);
          expect(calls.map((c) => `${c.targetKind}`)).toEqual(["cjs", "cjs", "cjs", "esm"]);
          expect(calls[0].entryPath).toBe(calls[1].entryPath);
          expect(calls[2].entryPath).not.toBe(calls[0].entryPath);
          for (const c of calls) {
            expect(c.inputs).toHaveLength(runs);
            expect(c.inputs).toEqual(calls[0].inputs);
          }
        }
      }),
      { numRuns: 100 },
    );
  });
});
