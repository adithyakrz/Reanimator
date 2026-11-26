import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { defaultDeps, REPORT_JSON, REPORT_MD, runResurrection } from "../../src/pipeline/pipeline.js";
import { fromJson } from "../../src/report/report.js";
import type { Sandbox, SandboxRunResult } from "../../src/sandbox/sandbox.js";
import { FixturePackageSource } from "../doubles/fixture-package-source.js";

const FIXTURE = path.resolve(__dirname, "..", "fixtures", "cjs-noisy");
const ONE_MIB = 1024 * 1024;

let tmp: string;

beforeEach(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), "reanimator-e2e-"));
});

afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

describe("cjs-noisy end to end", () => {
  it("caps captured output at 1 MiB, flags truncation, and still completes with a report", { timeout: 240_000 }, async () => {
    const base = defaultDeps();
    const runs: SandboxRunResult[] = [];
    // Observing wrapper around the real Sandbox; package code still runs only in the child process.
    const sandbox: Sandbox = {
      ...base.sandbox,
      runCalls: async (...args) => {
        const result = await base.sandbox.runCalls(...args);
        runs.push(result);
        return result;
      },
    };
    const deps = { ...base, sandbox, packages: new FixturePackageSource(FIXTURE) };

    const { report, jobDir } = await runResurrection(
      { packageSpec: "cjs-noisy", outDir: path.join(tmp, "out"), seed: 20240607, runs: 5 },
      deps,
    );

    // Output was capped and flagged.
    expect(runs.length).toBeGreaterThan(0);
    expect(runs.some((r) => r.outputTruncated)).toBe(true);
    for (const r of runs) {
      expect(Buffer.byteLength(r.stdout, "utf8")).toBeLessThanOrEqual(ONE_MIB);
      expect(Buffer.byteLength(r.stderr, "utf8")).toBeLessThanOrEqual(ONE_MIB);
    }

    // The job completed and wrote a report.
    expect(report.stoppedAt).toBeNull();
    expect(report.functionsCompared).toBeGreaterThanOrEqual(1);
    const json = fromJson(await readFile(path.join(jobDir, REPORT_JSON), "utf8"));
    expect(json.stoppedAt).toBeNull();
    const md = await readFile(path.join(jobDir, REPORT_MD), "utf8");
    expect(md.length).toBeGreaterThan(0);
  });
});
