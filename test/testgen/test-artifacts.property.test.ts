import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "vitest";
import fc from "fast-check";
import type { BehaviorSpec, ExportedFunctionSpec, TypeDescriptor } from "../../src/analyzer/behavior-spec.js";
import { typeKey } from "../../src/testgen/arbitraries.js";
import { FileTestGenerator } from "../../src/testgen/test-generator.js";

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
    fc.string({ maxLength: 5 }).map((value): TypeDescriptor => ({ kind: "literal", value })),
    tie("t").map((element): TypeDescriptor => ({ kind: "array", element })),
    fc.array(tie("t"), { maxLength: 2 }).map((members): TypeDescriptor => ({ kind: "union", members })),
    fc
      .dictionary(fc.string({ maxLength: 5 }), tie("t"), { maxKeys: 2 })
      .map((properties): TypeDescriptor => ({ kind: "object", properties })),
  ),
})).t;

const fnArb = (name: string): fc.Arbitrary<ExportedFunctionSpec> =>
  fc.array(typeArb, { maxLength: 3 }).map((types) => ({
    name,
    moduleFormat: "commonjs" as const,
    parameters: types.map((type, i) => ({ name: `p${i}`, slot: { type, provenance: "declared" as const } })),
    returnType: { type: { kind: "unknown" } as TypeDescriptor, provenance: "unknown" as const },
  }));

const specArb: fc.Arbitrary<BehaviorSpec> = fc
  .uniqueArray(fc.stringMatching(/^[A-Za-z][A-Za-z0-9_]{0,8}$/), {
    minLength: 1,
    maxLength: 4,
    selector: (n) => n.toLowerCase(),
  })
  .chain((names) => fc.tuple(...names.map(fnArb)))
  .map((functions) => ({
    schemaVersion: 1,
    package: { name: "p", version: "1.0.0" },
    moduleFormat: "commonjs" as const,
    functions,
  }));

describe("FileTestGenerator artifacts", () => {
  // Feature: reanimator, Property 16: Test artifact completeness
  // **Validates: Requirements 4.1, 4.2, 4.4, 4.7**
  it("Property 16: Test artifact completeness", async () => {
    await fc.assert(
      fc.asyncProperty(specArb, fc.integer({ min: 0, max: 2 ** 31 - 1 }), async (spec, seed) => {
        const dir = await mkdtemp(path.join(os.tmpdir(), "reanimator-p16-"));
        try {
          const out = await new FileTestGenerator().generate(spec, dir, { seed, numRuns: 5 });
          const testsDir = path.join(dir, "tests");
          const files = (await readdir(testsDir)).sort();

          // 4.4: everything is a .ts file inside the job output directory.
          const all = [out.generatorsFile, ...out.propertyFiles.map((p) => p.file)];
          for (const f of all) {
            if (path.dirname(f) !== testsDir || !f.endsWith(".ts")) throw new Error(`bad location ${f}`);
          }
          // 4.1: exactly one property file per function (plus generators.ts, nothing else).
          if (out.propertyFiles.length !== spec.functions.length) throw new Error("property file count");
          const expected = ["generators.ts", ...out.propertyFiles.map((p) => path.basename(p.file))].sort();
          if (new Set(expected).size !== expected.length) throw new Error("duplicate file names");
          if (JSON.stringify(files) !== JSON.stringify(expected)) throw new Error(`files ${files} != ${expected}`);
          if (!files.filter((f) => f !== "generators.ts").every((f) => f.endsWith(".property.ts"))) {
            throw new Error("non-property file");
          }

          // 4.2: one export per distinct typeKey.
          const keys = new Set(spec.functions.flatMap((f) => f.parameters.map((p) => typeKey(p.slot.type))));
          const generators = await readFile(out.generatorsFile, "utf8");
          const exportCount = generators.split("\n").filter((l) => l.startsWith("export const ")).length;
          if (exportCount !== keys.size) throw new Error(`exports ${exportCount} != ${keys.size}`);
          if (new Set(out.generators.map((g) => g.typeKey)).size !== keys.size) throw new Error("typeKeys");
          for (const g of out.generators) {
            if (!generators.includes(`export const ${g.exportName}:`)) throw new Error("missing export");
          }

          // 4.7: every property file carries the supplied seed.
          for (const p of out.propertyFiles) {
            const text = await readFile(p.file, "utf8");
            if (!text.includes(`export const seed = ${seed};`) || !text.includes("{ seed, numRuns")) {
              throw new Error(`seed missing in ${p.file}`);
            }
          }
          if (out.seed !== seed) throw new Error("seed not echoed");
        } finally {
          await rm(dir, { recursive: true, force: true });
        }
      }),
      { numRuns: 100 },
    );
  }, 300_000);
});
