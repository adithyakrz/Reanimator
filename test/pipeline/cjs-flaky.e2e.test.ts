import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { defaultDeps, REPORT_JSON, REPORT_MD, runResurrection } from "../../src/pipeline/pipeline.js";
import { fromJson, NO_COMPARABLE_WARNING } from "../../src/report/report.js";
import { FixturePackageSource } from "../doubles/fixture-package-source.js";

const FIXTURE = path.resolve(__dirname, "..", "fixtures", "cjs-flaky");

let tmp: string;

beforeEach(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), "reanimator-e2e-"));
});

afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

describe("cjs-flaky end to end", () => {
  it("excludes the only function and reports an inconclusive verdict", { timeout: 240_000 }, async () => {
    const deps = { ...defaultDeps(), packages: new FixturePackageSource(FIXTURE) };
    const { report, jobDir } = await runResurrection(
      { packageSpec: "cjs-flaky", outDir: path.join(tmp, "out"), seed: 20240607, runs: 20 },
      deps,
    );

    expect(report.verdict).toBe("inconclusive");
    expect(report.functionsTotal).toBe(1);
    expect(report.functionsCompared).toBe(0);
    expect(report.excludedFunctions).toHaveLength(1);
    expect(report.excludedFunctions[0]!.reason.length).toBeGreaterThan(0);
    expect(report.warnings).toContain(NO_COMPARABLE_WARNING);

    const json = fromJson(await readFile(path.join(jobDir, REPORT_JSON), "utf8"));
    expect(json.verdict).toBe("inconclusive");
    expect(json.warnings).toContain(NO_COMPARABLE_WARNING);

    const md = await readFile(path.join(jobDir, REPORT_MD), "utf8");
    expect(md).toContain("Functions compared: 0 of 1");
  });
});
