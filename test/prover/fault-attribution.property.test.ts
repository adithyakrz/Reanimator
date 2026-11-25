import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fc from "fast-check";
import type { ExportedFunctionSpec } from "../../src/analyzer/behavior-spec.js";
import type { AcquiredPackage } from "../../src/package/package-source.js";
import { createProver } from "../../src/prover/prover.js";
import { MAX_DETAIL_RECORDS } from "../../src/report/report.js";
import type { CallOutcome } from "../../src/sandbox/sandbox.js";
import type { Wire } from "../../src/wire/codec.js";
import { FakeSandbox, type RecordedCall } from "../doubles/fake-sandbox.js";

const ORIGINAL_VALUE = 1 as unknown as Wire;
const FAULT_VALUE = 2 as unknown as Wire;
const ORIGINAL_OUTCOME: CallOutcome = { kind: "return", value: ORIGINAL_VALUE };
const FAULT_OUTCOME: CallOutcome = { kind: "return", value: FAULT_VALUE };

const fnSpec = (name: string): ExportedFunctionSpec => ({
  name,
  moduleFormat: "commonjs",
  parameters: [{ name: "a", slot: { type: { kind: "number" }, provenance: "declared" } }],
  returnType: { type: { kind: "unknown" }, provenance: "unknown" },
});

/** A set of case indices in [0, runs) at which a fault is injected; may be empty. */
const faultSetArb = (runs: number) => fc.uniqueArray(fc.integer({ min: 0, max: runs - 1 }), { maxLength: runs });

const scenarioArb = fc.integer({ min: 1, max: 40 }).chain((runs) =>
  fc.record({
    runs: fc.constant(runs),
    seed: fc.integer(),
    // Which entry points get faults: only cjs, only esm, or both (each with a non-empty set).
    target: fc.constantFrom<"cjs" | "esm" | "both">("cjs", "esm", "both"),
    cjsFaults: faultSetArb(runs).filter((s) => s.length > 0),
    esmFaults: faultSetArb(runs).filter((s) => s.length > 0),
  }),
);

describe("Prover fault attribution", () => {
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
    root = await mkdtemp(path.join(os.tmpdir(), "reanimator-p9-"));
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

  // Feature: reanimator, Property 9: Faults are attributed to the correct entry point and recorded
  // **Validates: Requirements 6.12, 8.4**
  it("Property 9: Faults are attributed to the correct entry point and recorded", async () => {
    await fc.assert(
      fc.asyncProperty(scenarioArb, async ({ runs, seed, target, cjsFaults, esmFaults }) => {
        const cjsSet = new Set(target === "esm" ? [] : cjsFaults);
        const esmSet = new Set(target === "cjs" ? [] : esmFaults);

        const script = (call: RecordedCall): CallOutcome[] => {
          if (call.entryPath.startsWith(original.packageDir)) return call.inputs.map(() => ORIGINAL_OUTCOME);
          const faults = call.targetKind === "esm" ? esmSet : cjsSet;
          return call.inputs.map((_, i) => (faults.has(i) ? FAULT_OUTCOME : ORIGINAL_OUTCOME));
        };
        const sandbox = new FakeSandbox({ scripts: { f0: script } });
        const spec = {
          schemaVersion: 1 as const,
          package: { name: "pkg", version: "1.0.0" },
          moduleFormat: "commonjs" as const,
          functions: [fnSpec("f0")],
        };
        const result = await createProver().prove(
          { spec, original, patched, options: { seed, runs } },
          sandbox,
        );

        expect(result.excludedFunctions).toHaveLength(0);
        expect(result.properties).toHaveLength(1);
        const prop = result.properties[0];
        const { cjs, esm } = prop.entryPoints;

        // Inputs the sandbox received for the patched entry points
        const patchedCall = (kind: "cjs" | "esm") =>
          sandbox.calls.find((c) => c.targetKind === kind && c.entryPath.startsWith(patched.packageDir))!;
        const inputsOf = { cjs: patchedCall("cjs").inputs, esm: patchedCall("esm").inputs };

        for (const [name, ep, faults] of [
          ["cjs", cjs, cjsSet],
          ["esm", esm, esmSet],
        ] as const) {
          // Counts are exact, and the other entry point's faults never leak in.
          expect(ep.casesRun).toBe(runs);
          expect(ep.mismatches).toBe(faults.size);
          expect(ep.timeouts).toBe(0);
          expect(ep.result).toBe(faults.size === 0 ? "pass" : "fail");

          // Records are capped, in case order, and each carries the full detail.
          const expectedIdx = [...faults].sort((a, b) => a - b).slice(0, MAX_DETAIL_RECORDS);
          expect(ep.mismatchDetails.map((d) => d.caseIndex)).toEqual(expectedIdx);
          for (const d of ep.mismatchDetails) {
            expect(d.functionName).toBe("f0");
            expect(d.entryPoint).toBe(name);
            expect(d.input).toEqual(inputsOf[name][d.caseIndex]);
            expect(d.originalResult).toEqual(ORIGINAL_OUTCOME);
            expect(d.patchedResult).toEqual(FAULT_OUTCOME);
          }
        }

        // The aggregate keeps both entry points' faults, and a fault in either fails the property.
        expect(prop.mismatches).toBe(cjsSet.size + esmSet.size);
        expect(prop.result).toBe(cjsSet.size + esmSet.size === 0 ? "pass" : "fail");
      }),
      { numRuns: 100 },
    );
  });
});
