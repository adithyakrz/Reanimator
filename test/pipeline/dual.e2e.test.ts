import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { defaultDeps, REPORT_JSON, REPORT_MD, runResurrection } from "../../src/pipeline/pipeline.js";
import { DISCLAIMER, fromJson } from "../../src/report/report.js";
import { FixturePackageSource } from "../doubles/fixture-package-source.js";

const FIXTURE = path.resolve(__dirname, "..", "fixtures", "dual");

let tmp: string;

beforeEach(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), "reanimator-e2e-"));
});

afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

describe("dual end to end", () => {
  it("stops at patch because the package is already dual", { timeout: 240_000 }, async () => {
    const deps = { ...defaultDeps(), packages: new FixturePackageSource(FIXTURE) };
    const { report, jobDir, deliverable } = await runResurrection(
      { packageSpec: "dual", outDir: path.join(tmp, "out"), seed: 20240607, runs: 20 },
      deps,
    );

    expect(report.verdict).toBe("fail");
    expect(report.stoppedAt?.step).toBe("patch");
    expect(report.stoppedAt?.reason).toMatch(/already dual/i);
    expect(report.functionsCompared).toBe(0);
    expect(deliverable).toBeNull();
    expect(report.disclaimer).toBe(DISCLAIMER);

    const jsonText = await readFile(path.join(jobDir, REPORT_JSON), "utf8");
    const json = fromJson(jsonText);
    expect(json.verdict).toBe("fail");
    expect(json.stoppedAt?.step).toBe("patch");
    expect(json.stoppedAt?.reason).toMatch(/already dual/i);
    expect(jsonText).toContain(DISCLAIMER);

    const md = await readFile(path.join(jobDir, REPORT_MD), "utf8");
    expect(md).toContain("Stopped at step: patch");
    expect(md).toContain(DISCLAIMER);
  });
});
