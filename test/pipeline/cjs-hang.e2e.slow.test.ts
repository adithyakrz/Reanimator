import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { defaultDeps, REPORT_JSON, REPORT_MD, runResurrection } from "../../src/pipeline/pipeline.js";
import { fromJson } from "../../src/report/report.js";
import { FixturePackageSource } from "../doubles/fixture-package-source.js";

const FIXTURE = path.resolve(__dirname, "..", "fixtures", "cjs-hang");

let tmp: string;

beforeEach(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), "reanimator-e2e-"));
});

afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

describe("cjs-hang end to end", () => {
  it("records hanging calls as Timeout_Cases, keeps running, and fails", { timeout: 240_000 }, async () => {
    const deps = { ...defaultDeps(), packages: new FixturePackageSource(FIXTURE) };
    const { report, jobDir } = await runResurrection(
      {
        packageSpec: "cjs-hang",
        outDir: path.join(tmp, "out"),
        seed: 20240607,
        runs: 20,
        limits: { perCallTimeoutMs: 100, overallTimeoutMs: 60_000 },
      },
      deps,
    );

    expect(report.verdict).toBe("fail");
    expect(report.functionsCompared).toBeGreaterThanOrEqual(1);
    expect(report.stoppedAt).toBeNull();

    // The run continued past the hangs: every function still ran all of its cases.
    expect(report.properties.length).toBeGreaterThanOrEqual(1);
    for (const p of report.properties) {
      expect(p.casesRun).toBe(20);
      expect(p.mismatches).toBe(0);
    }

    const totalTimeouts = report.properties.reduce((n, p) => n + p.timeouts, 0);
    expect(totalTimeouts).toBeGreaterThan(0);
    const spin = report.properties.find((p) => p.name.startsWith("spin:"));
    expect(spin?.timeouts ?? 0).toBeGreaterThan(0);
    expect(spin?.result).toBe("fail");
    const wait = report.properties.find((p) => p.name.startsWith("wait:"));
    expect(wait?.timeouts ?? 0).toBeGreaterThan(0);
    const details = report.properties.flatMap((p) => [p.entryPoints.cjs, p.entryPoints.esm]).flatMap((e) => e.timeoutDetails);
    expect(details.length).toBeGreaterThan(0);

    const json = fromJson(await readFile(path.join(jobDir, REPORT_JSON), "utf8"));
    expect(json.verdict).toBe("fail");
    const md = await readFile(path.join(jobDir, REPORT_MD), "utf8");
    expect(md).toContain("Timeouts");
  });
});
