import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { runCli } from "../../src/cli/cli.js";
import type { ResurrectOptions } from "../../src/pipeline/events.js";
import { captureIo, fakeCliDeps, fakeResurrectResult, fakeScanResult } from "../doubles/fake-cli-deps.js";

const positiveInt = fc.integer({ min: 1, max: 1_000_000 });
const seed = fc.integer({ min: -1_000_000_000, max: 1_000_000_000 });
const outDir = fc.stringMatching(/^[a-z][a-z0-9_]{0,7}(\/[a-z][a-z0-9_]{0,7}){0,2}$/);

// Feature: reanimator, Property 29: CLI options reach the components
// **Validates: Requirements 9.3, 9.4, 9.5, 9.6**
describe("Property 29: CLI options reach the components", () => {
  it("--threshold reaches Scanner.scan as stalenessThresholdDays", async () => {
    await fc.assert(
      fc.asyncProperty(positiveInt, async (threshold) => {
        const seen: unknown[] = [];
        const deps = fakeCliDeps();
        deps.scanner = {
          scan: async (_source, options) => {
            seen.push(options?.stalenessThresholdDays);
            return fakeScanResult(0);
          },
        };
        const { io } = captureIo();
        await runCli(["scan", "package.json", `--threshold=${threshold}`], deps, io);
        expect(seen).toEqual([threshold]);
      }),
      { numRuns: 100 },
    );
  });

  it("--seed, --runs and --out reach runResurrection as seed, runs and outDir", async () => {
    await fc.assert(
      fc.asyncProperty(seed, positiveInt, outDir, async (s, runs, out) => {
        const seen: ResurrectOptions[] = [];
        const deps = fakeCliDeps();
        deps.runResurrection = async (options) => {
          seen.push(options);
          return fakeResurrectResult("pass");
        };
        const { io } = captureIo();
        await runCli(["resurrect", "pkg", `--seed=${s}`, `--runs=${runs}`, `--out=${out}`], deps, io);
        expect(seen).toHaveLength(1);
        expect(seen[0]?.seed).toBe(s);
        expect(seen[0]?.runs).toBe(runs);
        expect(seen[0]?.outDir).toBe(out);
      }),
      { numRuns: 100 },
    );
  });
});
