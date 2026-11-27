import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { runCli, SANDBOX_WARNING } from "../../src/cli/cli.js";
import type { Verdict } from "../../src/report/report.js";
import { captureIo, fakeCliDeps, fakeReport, fakeResurrectResult, fakeScanResult } from "../doubles/fake-cli-deps.js";

const verdict = fc.constantFrom<Verdict>("pass", "fail", "inconclusive");
const flaggedCount = fc.integer({ min: 0, max: 50 });
const jsonFlag = fc.boolean();

// Feature: reanimator, Property 30: CLI output channels
// **Validates: Requirements 9.7, 9.8**
describe("Property 30: CLI output channels", () => {
  it("scan --json writes exactly one JSON document to stdout that equals the ScanResult", async () => {
    await fc.assert(
      fc.asyncProperty(flaggedCount, async (flagged) => {
        const result = fakeScanResult(flagged);
        const deps = fakeCliDeps({ scan: async () => result });
        const { out, io } = captureIo();
        await runCli(["scan", "package.json", "--json"], deps, io);
        const stdout = out.join("");
        expect(JSON.parse(stdout)).toEqual(result);
      }),
      { numRuns: 100 },
    );
  });

  it("resurrect --json writes exactly one JSON document to stdout that equals the report, warning on stderr", async () => {
    await fc.assert(
      fc.asyncProperty(verdict, async (v) => {
        const deps = fakeCliDeps({ resurrect: async () => fakeResurrectResult(v) });
        const { out, err, io } = captureIo();
        await runCli(["resurrect", "pkg", "--json"], deps, io);
        const stdout = out.join("");
        expect(JSON.parse(stdout)).toEqual(fakeReport(v));
        expect(stdout).not.toContain(SANDBOX_WARNING);
        expect(err.join("")).toContain(SANDBOX_WARNING);
      }),
      { numRuns: 100 },
    );
  });

  it("resurrect prints the Sandbox warning on stderr and never on stdout, with or without --json", async () => {
    await fc.assert(
      fc.asyncProperty(verdict, jsonFlag, async (v, json) => {
        const deps = fakeCliDeps({ resurrect: async () => fakeResurrectResult(v) });
        const { out, err, io } = captureIo();
        await runCli(["resurrect", "pkg", ...(json ? ["--json"] : [])], deps, io);
        expect(err.join("")).toContain("not a security boundary");
        expect(err.join("")).toContain("container or a virtual machine");
        expect(out.join("")).not.toContain("not a security boundary");
      }),
      { numRuns: 100 },
    );
  });
});
