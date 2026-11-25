import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fc from "fast-check";
import type { ExportedFunctionSpec } from "../../src/analyzer/behavior-spec.js";
import type { AcquiredPackage } from "../../src/package/package-source.js";
import { createProver } from "../../src/prover/prover.js";
import type { CallOutcome } from "../../src/sandbox/sandbox.js";
import type { Wire } from "../../src/wire/codec.js";
import { FakeSandbox, type RecordedCall } from "../doubles/fake-sandbox.js";

const fn = (name: string): ExportedFunctionSpec => ({
  name,
  moduleFormat: "commonjs",
  parameters: [{ name: "x", slot: { type: { kind: "number" }, provenance: "declared" } }],
  returnType: { type: { kind: "unknown" }, provenance: "unknown" },
});

const ret = (n: number | null): CallOutcome => ({ kind: "return", value: n as unknown as Wire });

/** Per function: undefined = stable; otherwise the case indexes (as fractions of runs) where run B differs. */
const planArb = fc.array(fc.option(fc.array(fc.nat(), { minLength: 1, maxLength: 3 }), { nil: undefined }), {
  minLength: 1,
  maxLength: 4,
});

describe("Prover flaky function exclusion", () => {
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
    root = await mkdtemp(path.join(os.tmpdir(), "reanimator-p7-"));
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

  // Feature: reanimator, Property 7: Flaky functions are excluded and recorded
  // **Validates: Requirements 6.9, 6.10, 8.6, 8.11**
  it("Property 7: Flaky functions are excluded and recorded", async () => {
    await fc.assert(
      fc.asyncProperty(planArb, fc.integer(), fc.integer({ min: 1, max: 10 }), async (plan, seed, runs) => {
        const functions = plan.map((_, i) => fn(`f${i}`));
        // Run B of a flaky function differs at these case indexes; the first one is reported.
        const diffs = plan.map((p) => (p === undefined ? undefined : [...new Set(p.map((n) => n % runs))]));
        const originalCalls = new Map<string, number>();
        const scripts: Record<string, (call: RecordedCall) => CallOutcome[]> = {};
        functions.forEach((f, i) => {
          scripts[f.name] = (call) => {
            const d = diffs[i];
            if (d === undefined || !call.entryPath.startsWith(original.installRoot)) {
              return call.inputs.map(() => ret(null));
            }
            const n = (originalCalls.get(f.name) ?? 0) + 1;
            originalCalls.set(f.name, n);
            return call.inputs.map((_, k) => (n === 2 && d.includes(k) ? ret(1) : ret(null)));
          };
        });
        const sandbox = new FakeSandbox({ scripts });
        const spec = {
          schemaVersion: 1 as const,
          package: { name: "pkg", version: "1.0.0" },
          moduleFormat: "commonjs" as const,
          functions,
        };
        const result = await createProver().prove({ spec, original, patched, options: { seed, runs } }, sandbox);

        const flaky = functions.filter((_, i) => diffs[i] !== undefined);
        expect(result.excludedFunctions.map((e) => e.functionName)).toEqual(flaky.map((f) => f.name));
        for (const e of result.excludedFunctions) {
          const d = diffs[functions.findIndex((f) => f.name === e.functionName)]!;
          expect(e.reason).toContain(`case index ${Math.min(...d)}`);
        }
        // Excluded functions are never run against the patched versions and have no property result.
        for (const f of flaky) {
          const calls = sandbox.calls.filter((c) => c.fnName === f.name);
          expect(calls).toHaveLength(2);
          expect(calls.every((c) => c.entryPath.startsWith(original.installRoot))).toBe(true);
          expect(result.properties.some((p) => p.functionName === f.name)).toBe(false);
        }
        // functionsCompared = functionsTotal - exclusions, and stable functions are all compared.
        expect(result.properties).toHaveLength(functions.length - result.excludedFunctions.length);
        expect(result.properties.map((p) => p.functionName)).toEqual(
          functions.filter((_, i) => diffs[i] === undefined).map((f) => f.name),
        );
      }),
      { numRuns: 100 },
    );
  });
});
