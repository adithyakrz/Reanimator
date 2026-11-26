import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runCli, SANDBOX_WARNING, type CliDeps } from "../../src/cli/cli.js";
import { defaultDeps, REPORT_JSON, REPORT_MD, runResurrection } from "../../src/pipeline/pipeline.js";
import { DISCLAIMER, fromJson } from "../../src/report/report.js";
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
  return { runResurrection: (options) => runResurrection(options, pipelineDeps) };
}

const unusedDeps: CliDeps = {
  runResurrection: () => Promise.reject(new Error("pipeline must not run")),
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
