import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fc from "fast-check";
import type { ExportedFunctionSpec } from "../../src/analyzer/behavior-spec.js";
import type { AcquiredPackage } from "../../src/package/package-source.js";
import { DEFAULT_RUNS, createProver } from "../../src/prover/prover.js";
import type { CallOutcome } from "../../src/sandbox/sandbox.js";
import type { Wire } from "../../src/wire/codec.js";
import { FakeSandbox, type RecordedCall } from "../doubles/fake-sandbox.js";

type CaseKind = "match" | "mismatch" | "timeout-call" | "timeout-overall";

const ORIGINAL_VALUE = 1 as unknown as Wire;
const OTHER_VALUE = 2 as unknown as Wire;

function outcomeFor(kind: CaseKind): CallOutcome {
  switch (kind) {
    case "match":
      return { kind: "return", value: ORIGINAL_VALUE };
    case "mismatch":
      return { kind: "return", value: OTHER_VALUE };
    case "timeout-call":
      return { kind: "timeout", reason: "per-call" };
    case "timeout-overall":
      return { kind: "timeout", reason: "overall" };
  }
}

const kindArb = fc.constantFrom<CaseKind>("match", "mismatch", "timeout-call", "timeout-overall");

const fnSpec = (name: string): ExportedFunctionSpec => ({
  name,
  moduleFormat: "commonjs",
  parameters: [{ name: "a", slot: { type: { kind: "number" }, provenance: "declared" } }],
  returnType: { type: { kind: "unknown" }, provenance: "unknown" },
});

/** Scenario: requested runs (undefined => default) and per-function, per-entry-point case kinds. */
const scenarioArb = fc
  .tuple(fc.option(fc.integer({ min: 1, max: 30 }), { nil: undefined }), fc.integer({ min: 1, max: 3 }))
  .chain(([runs, fnCount]) => {
    const n = runs ?? DEFAULT_RUNS;
    const kinds = fc.array(kindArb, { minLength: n, maxLength: n });
    return fc.record({
      runs: fc.constant(runs),
      seed: fc.integer(),
      cjs: fc.array(kinds, { minLength: fnCount, maxLength: fnCount }),
      esm: fc.array(kinds, { minLength: fnCount, maxLength: fnCount }),
    });
  });

describe("Prover case accounting", () => {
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
    root = await mkdtemp(path.join(os.tmpdir(), "reanimator-p8-"));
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

  // Feature: reanimator, Property 8: Case accounting and timeouts do not stop the run
  // **Validates: Requirements 6.3, 6.6, 6.11, 8.1**
  it("Property 8: Case accounting and timeouts do not stop the run", async () => {
    await fc.assert(
      fc.asyncProperty(scenarioArb, async ({ runs, seed, cjs, esm }) => {
        const names = cjs.map((_, i) => `f${i}`);
        const expectedRuns = runs ?? DEFAULT_RUNS;
        const script = (plan: CaseKind[][]) => (call: RecordedCall) => {
          const idx = names.indexOf(call.fnName);
          const isOriginal = call.entryPath.startsWith(original.packageDir);
          return call.inputs.map((_, i) => (isOriginal ? outcomeFor("match") : outcomeFor(plan[idx][i])));
        };
        const sandbox = new FakeSandbox({
          scripts: Object.fromEntries(
            names.flatMap((n, i) => [
              [`cjs:${n}`, script(cjs)],
              [`esm:${n}`, script(esm)],
              [n, script(i % 2 === 0 ? cjs : esm)],
            ]),
          ),
        });
        // keyed scripts `cjs:name` / `esm:name` take precedence over the plain-name script
        const spec = {
          schemaVersion: 1 as const,
          package: { name: "pkg", version: "1.0.0" },
          moduleFormat: "commonjs" as const,
          functions: names.map(fnSpec),
        };
        const options = runs === undefined ? { seed } : { seed, runs };
        const result = await createProver().prove({ spec, original, patched, options }, sandbox);

        expect(result.excludedFunctions).toHaveLength(0);
        expect(result.properties.map((p) => p.functionName)).toEqual(names);

        const count = (plan: CaseKind[]) => ({
          mismatches: plan.filter((k) => k === "mismatch").length,
          timeouts: plan.filter((k) => k.startsWith("timeout")).length,
          matches: plan.filter((k) => k === "match").length,
        });

        result.properties.forEach((p, i) => {
          for (const [ep, plan] of [
            [p.entryPoints.cjs, cjs[i]],
            [p.entryPoints.esm, esm[i]],
          ] as const) {
            const exp = count(plan);
            expect(ep.casesRun).toBe(expectedRuns);
            expect(ep.mismatches).toBe(exp.mismatches);
            expect(ep.timeouts).toBe(exp.timeouts);
            // every case counted exactly once, later cases still evaluated after timeouts
            expect(exp.matches + ep.mismatches + ep.timeouts).toBe(ep.casesRun);
            expect(ep.result).toBe(exp.mismatches === 0 && exp.timeouts === 0 ? "pass" : "fail");
            // detail records point at the exact scripted cases (up to the cap)
            for (const d of ep.timeoutDetails) expect(plan[d.caseIndex].startsWith("timeout")).toBe(true);
            for (const d of ep.mismatchDetails) expect(plan[d.caseIndex]).toBe("mismatch");
          }
          const cjsC = count(cjs[i]);
          const esmC = count(esm[i]);
          expect(p.name).toContain(names[i]);
          expect(p.casesRun).toBe(expectedRuns);
          expect(p.mismatches).toBe(cjsC.mismatches + esmC.mismatches);
          expect(p.timeouts).toBe(cjsC.timeouts + esmC.timeouts);
          expect(p.result).toBe(p.mismatches === 0 && p.timeouts === 0 ? "pass" : "fail");
          expect(p.result).toBe(p.entryPoints.cjs.result === "pass" && p.entryPoints.esm.result === "pass" ? "pass" : "fail");
        });
      }),
      { numRuns: 100 },
    );
  });
});
