import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runCli, SANDBOX_WARNING, type CliDeps } from "../../src/cli/cli.js";
import { defaultDeps, REPORT_JSON, REPORT_MD, runResurrection } from "../../src/pipeline/pipeline.js";
import { DISCLAIMER, fromJson } from "../../src/report/report.js";
import { scan, type ManifestSource, type ScanOptions, type ScanResult } from "../../src/scanner/scanner.js";
import { FixturePackageSource } from "../doubles/fixture-package-source.js";
import { readFileSync } from "node:fs";

const FIXTURES = path.resolve(__dirname, "..", "fixtures");
const README = path.resolve(__dirname, "..", "..", "README.md");

let tmp: string;

beforeEach(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), "reanimator-cli-"));
});

afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

function capture() {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, io: { stdout: (t: string) => void out.push(t), stderr: (t: string) => void err.push(t) } };
}

function realDeps(fixture: string): CliDeps {
  const pipelineDeps = { ...defaultDeps(), packages: new FixturePackageSource(path.join(FIXTURES, fixture)) };
  return { runResurrection: (options) => runResurrection(options, pipelineDeps), scanner: unusedDeps.scanner };
}

const unusedDeps: CliDeps = {
  runResurrection: () => Promise.reject(new Error("pipeline must not run")),
  scanner: { scan: () => Promise.reject(new Error("scanner must not run")) },
};

const offlineScanner: CliDeps = {
  ...unusedDeps,
  scanner: {
    scan: (source, options) =>
      scan(source, { ...options, registry: { getPackument: () => Promise.reject(new Error("no network in tests")) } }),
  },
};

describe("CLI basics", () => {
  it("--help exits 0 and prints usage", async () => {
    const { out, io } = capture();
    expect(await runCli(["--help"], unusedDeps, io)).toBe(0);
    expect(out.join("")).toContain("reanimator resurrect");
  });

  it("an unknown option exits 2 without running the pipeline", async () => {
    const { err, io } = capture();
    expect(await runCli(["resurrect", "pkg", "--bogus"], unusedDeps, io)).toBe(2);
    expect(err.join("")).toContain("--bogus");
  });

  it("README contains the Sandbox-not-a-security-boundary warning", () => {
    const readme = readFileSync(README, "utf8").replace(/\s+/g, " ");
    expect(readme).toContain(SANDBOX_WARNING);
  });
});

describe("CLI resurrect end to end", () => {
  it("cjs-pure: warns on stderr, writes both reports, exits 0", { timeout: 240_000 }, async () => {
    const { out, err, io } = capture();
    const outDir = path.join(tmp, "out");
    const code = await runCli(
      ["resurrect", "cjs-pure", "--seed", "20240607", "--runs", "20", "--out", outDir],
      realDeps("cjs-pure"),
      io,
    );
    expect(code).toBe(0);
    expect(err.join("")).toContain(SANDBOX_WARNING);
    expect(out.join("")).toContain("Verdict: pass");

    const jobDir = /Reports written to: (.+)/.exec(out.join(""))![1]!.trim();
    const json = fromJson(await readFile(path.join(jobDir, REPORT_JSON), "utf8"));
    expect(json.verdict).toBe("pass");
    expect(json.functionsCompared).toBeGreaterThanOrEqual(1);
    expect(await readFile(path.join(jobDir, REPORT_MD), "utf8")).toContain(DISCLAIMER);
  });

  it("cjs-flaky: exits 1 (inconclusive)", { timeout: 240_000 }, async () => {
    const { out, io } = capture();
    const code = await runCli(
      ["resurrect", "cjs-flaky", "--seed", "20240607", "--runs", "20", "--out", path.join(tmp, "out")],
      realDeps("cjs-flaky"),
      io,
    );
    expect(code).toBe(1);
    expect(out.join("")).toContain("Verdict: inconclusive");
  });
});

function scanResult(flaggedCount: number): ScanResult {
  return {
    manifestPath: "package.json",
    scannedAt: "2024-06-07T00:00:00.000Z",
    stalenessThresholdDays: 730,
    dependencies: [
      { name: "left-pad", resolvedVersion: "1.3.0", lastPublish: "2018-01-01T00:00:00.000Z", status: flaggedCount > 0 ? "deprecated" : "ok", reasons: flaggedCount > 0 ? ["deprecated"] : [] },
    ],
    flaggedCount,
  };
}

function fakeScanner(result: ScanResult, calls: Array<{ source: ManifestSource; options?: ScanOptions }> = []): CliDeps {
  return {
    ...unusedDeps,
    scanner: {
      scan: async (source, options) => {
        calls.push({ source, options });
        return result;
      },
    },
  };
}

describe("CLI scan", () => {
  it("passes the manifest path and --threshold to the scanner", async () => {
    const calls: Array<{ source: ManifestSource; options?: ScanOptions }> = [];
    const { io } = capture();
    await runCli(["scan", "package.json", "--threshold", "30"], fakeScanner(scanResult(0), calls), io);
    expect(calls).toEqual([{ source: { kind: "path", path: "package.json" }, options: { stalenessThresholdDays: 30 } }]);
  });

  it("exits 0 with no flagged package and prints a human summary", async () => {
    const { out, io } = capture();
    expect(await runCli(["scan", "package.json"], fakeScanner(scanResult(0)), io)).toBe(0);
    expect(out.join("")).toContain("Flagged: 0");
  });

  it("--json prints exactly one JSON document and exits 1 when a package is flagged", async () => {
    const { out, io } = capture();
    const result = scanResult(1);
    expect(await runCli(["scan", "package.json", "--json"], fakeScanner(result), io)).toBe(1);
    expect(JSON.parse(out.join(""))).toEqual(result);
  });

  it.each([
    ["missing", path.join("does-not-exist", "package.json"), 3],
    ["unsupported-name", "manifest.json", 2],
  ])("maps a %s manifest error to exit %d", async (_kind, manifest, expected) => {
    const { out, err, io } = capture();
    expect(await runCli(["scan", path.join(tmp, manifest)], offlineScanner, io)).toBe(expected);
    expect(out).toEqual([]);
    expect(err.join("")).toMatch(/manifest/i);
  });

  it("maps an invalid-json manifest to exit 3", async () => {
    const manifest = path.join(tmp, "package.json");
    await writeFile(manifest, "{ not json");
    const { err, io } = capture();
    expect(await runCli(["scan", manifest], offlineScanner, io)).toBe(3);
    expect(err.join("")).toContain("not valid JSON");
  });

  it("reports other scanner errors on stderr and exits 3", async () => {
    const { out, err, io } = capture();
    const deps: CliDeps = { ...unusedDeps, scanner: { scan: () => Promise.reject(new Error("boom")) } };
    expect(await runCli(["scan", "package.json"], deps, io)).toBe(3);
    expect(out).toEqual([]);
    expect(err.join("")).toContain("boom");
  });
});
