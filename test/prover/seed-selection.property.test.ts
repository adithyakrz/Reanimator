import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Analyzer } from "../../src/analyzer/analyzer.js";
import type { BehaviorSpec } from "../../src/analyzer/behavior-spec.js";
import { runResurrection, type PipelineDeps } from "../../src/pipeline/pipeline.js";
import { packageDirFor, type PackageSource } from "../../src/package/package-source.js";
import type { Patcher } from "../../src/patcher/patcher.js";
import { selectSeed } from "../../src/prover/compare.js";
import type { ProveInput, Prover } from "../../src/prover/prover.js";
import type { TestGenerator } from "../../src/testgen/test-generator.js";
import { FakeSandbox } from "../doubles/fake-sandbox.js";

const spec: BehaviorSpec = {
  schemaVersion: 1,
  package: { name: "demo", version: "1.0.0" },
  moduleFormat: "commonjs",
  functions: [
    {
      name: "f",
      moduleFormat: "commonjs",
      parameters: [],
      returnType: { type: { kind: "unknown" }, provenance: "unknown" },
    },
  ],
};

interface Seen {
  testgenSeeds: number[];
  proverSeeds: number[];
}

function makeDeps(random: () => number): { deps: PipelineDeps; seen: Seen } {
  const seen: Seen = { testgenSeeds: [], proverSeeds: [] };
  const packages: PackageSource = {
    async acquire(s, dir) {
      const packageDir = packageDirFor(dir, s.name);
      await mkdir(packageDir, { recursive: true });
      return { name: s.name, version: "1.0.0", installRoot: dir, packageDir };
    },
  };
  const analyzer: Analyzer = { analyze: async () => spec };
  const testGenerator: TestGenerator = {
    async generate(_s, _dir, options) {
      seen.testgenSeeds.push(options.seed);
      return {
        generatorsFile: "",
        generators: [],
        propertyFiles: [],
        seed: options.seed,
        compileDiagnostics: [],
      };
    },
  };
  const patcher: Patcher = {
    async patch(original) {
      return {
        status: "patched",
        patched: { ...original },
        summary: { added: [], modified: [], removed: [] },
      };
    },
  };
  const prover: Prover = {
    async prove(input: ProveInput) {
      seen.proverSeeds.push(input.options.seed);
      return { properties: [], excludedFunctions: [] };
    },
  };
  const deps: PipelineDeps = {
    sandbox: new FakeSandbox(),
    packages,
    analyzer,
    testGenerator,
    patcher,
    prover,
    random,
    now: () => new Date(0),
  };
  return { deps, seen };
}

describe("seed selection and recording", () => {
  let root: string;
  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), "reanimator-seed-"));
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  // Feature: reanimator, Property 4: Seed selection and recording
  // **Validates: Requirements 6.14, 8.1**
  it("selectSeed keeps a user seed unchanged and otherwise generates an unsigned 32-bit seed", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 2 ** 32 - 1 }), fc.double({ min: 0, max: 1, maxExcluded: true, noNaN: true }), (userSeed, r) => {
        expect(selectSeed(userSeed, () => 0.5)).toEqual({ seed: userSeed, source: "user" });
        const g = selectSeed(undefined, () => r);
        expect(g.source).toBe("generated");
        expect(Number.isInteger(g.seed)).toBe(true);
        expect(g.seed).toBeGreaterThanOrEqual(0);
        expect(g.seed).toBeLessThan(2 ** 32);
      }),
      { numRuns: 100 },
    );
  });

  // Feature: reanimator, Property 4: Seed selection and recording
  // **Validates: Requirements 6.14, 8.1**
  it("a user-supplied seed is used for sampling and recorded unchanged in the report", async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 0, max: 2 ** 32 - 1 }), async (userSeed) => {
        const { deps, seen } = makeDeps(() => 0.123);
        const { report } = await runResurrection({ packageSpec: "demo", outDir: root, seed: userSeed }, deps);
        expect(report.seed).toBe(userSeed);
        expect(report.seedSource).toBe("user");
        expect(seen.testgenSeeds).toEqual([userSeed]);
        expect(seen.proverSeeds).toEqual([userSeed]);
      }),
      { numRuns: 100 },
    );
  }, 60_000);

  // Feature: reanimator, Property 4: Seed selection and recording
  // **Validates: Requirements 6.14, 8.1**
  it("when no seed is supplied, the generated seed is used for sampling and recorded in the report", async () => {
    await fc.assert(
      fc.asyncProperty(fc.double({ min: 0, max: 1, maxExcluded: true, noNaN: true }), async (r) => {
        const { deps, seen } = makeDeps(() => r);
        const expected = selectSeed(undefined, () => r).seed;
        const { report } = await runResurrection({ packageSpec: "demo", outDir: root }, deps);
        expect(report.seedSource).toBe("generated");
        expect(report.seed).toBe(expected);
        expect(seen.testgenSeeds).toEqual([expected]);
        expect(seen.proverSeeds).toEqual([expected]);
      }),
      { numRuns: 100 },
    );
  }, 60_000);
});
