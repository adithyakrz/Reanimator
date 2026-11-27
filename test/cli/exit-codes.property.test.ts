import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { runCli } from "../../src/cli/cli.js";
import type { Verdict } from "../../src/report/report.js";
import { ManifestError, type ManifestErrorKind } from "../../src/scanner/manifest.js";
import { captureIo, fakeCliDeps, fakeResurrectResult, fakeScanResult } from "../doubles/fake-cli-deps.js";

const word = fc.stringMatching(/^[a-z]{1,8}$/);
const invalidNumber = fc.oneof(
  fc.constant("0"),
  fc.integer({ min: -1000, max: -1 }).map(String),
  fc.double({ noInteger: true, min: 0.1, max: 100 }).map(String),
  fc.stringMatching(/^[a-z]{1,6}$/),
);

// Feature: reanimator, Property 28: CLI exit codes
// **Validates: Requirements 9.9, 9.10, 9.11, 9.12, 9.13, 9.14, 9.16**
describe("Property 28: CLI exit codes", () => {
  it("scan exits 0 with no flagged package and 1 with at least one", async () => {
    await fc.assert(
      fc.asyncProperty(fc.nat({ max: 50 }), async (flagged) => {
        const { io } = captureIo();
        const deps = fakeCliDeps({ scan: async () => fakeScanResult(flagged) });
        expect(await runCli(["scan", "package.json"], deps, io)).toBe(flagged === 0 ? 0 : 1);
      }),
      { numRuns: 100 },
    );
  });

  it("scan maps ManifestError kinds to 3 (missing, invalid-json) and 2 (unsupported-name)", async () => {
    const expected: Record<ManifestErrorKind, number> = { missing: 3, "invalid-json": 3, "unsupported-name": 2 };
    await fc.assert(
      fc.asyncProperty(fc.constantFrom<ManifestErrorKind>("missing", "invalid-json", "unsupported-name"), word, async (kind, name) => {
        const { io } = captureIo();
        const deps = fakeCliDeps({ scan: () => Promise.reject(new ManifestError(kind, `${name}.json`)) });
        expect(await runCli(["scan", `${name}.json`], deps, io)).toBe(expected[kind]);
      }),
      { numRuns: 100 },
    );
  });

  it("resurrect exits 0 for pass and 1 for fail and inconclusive", async () => {
    await fc.assert(
      fc.asyncProperty(fc.constantFrom<Verdict>("pass", "fail", "inconclusive"), word, async (verdict, pkg) => {
        const { io } = captureIo();
        const deps = fakeCliDeps({ resurrect: async () => fakeResurrectResult(verdict) });
        expect(await runCli(["resurrect", pkg], deps, io)).toBe(verdict === "pass" ? 0 : 1);
      }),
      { numRuns: 100 },
    );
  });

  it("an unknown command, unknown option or invalid option value exits 2 without running anything", async () => {
    const usageErrors = fc.oneof(
      word.map((w) => ["x" + w]),
      word.map((w) => ["scan", "package.json", `--x${w}`]),
      word.map((w) => ["resurrect", "pkg", `--x${w}`]),
      invalidNumber.map((v) => ["scan", "package.json", `--threshold=${v}`]),
      invalidNumber.map((v) => ["resurrect", "pkg", `--runs=${v}`]),
      fc.stringMatching(/^[a-z]{1,6}$/).map((v) => ["resurrect", "pkg", `--seed=${v}`]),
    );
    await fc.assert(
      fc.asyncProperty(usageErrors, async (argv) => {
        const { err, io } = captureIo();
        expect(await runCli(argv, fakeCliDeps(), io)).toBe(2);
        expect(err.join("")).not.toBe("");
      }),
      { numRuns: 100 },
    );
  });

  it("an internal error exits 3 with the message on stderr", async () => {
    await fc.assert(
      fc.asyncProperty(fc.constantFrom("scan", "resurrect"), word, async (command, message) => {
        const { out, err, io } = captureIo();
        const fail = () => Promise.reject(new Error(message));
        const deps = fakeCliDeps({ scan: fail, resurrect: fail });
        const target = command === "scan" ? "package.json" : "pkg";
        expect(await runCli([command, target], deps, io)).toBe(3);
        expect(err.join("")).toContain(message);
        expect(out).toEqual([]);
      }),
      { numRuns: 100 },
    );
  });
});
