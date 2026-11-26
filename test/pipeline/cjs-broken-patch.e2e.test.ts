import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { defaultDeps, REPORT_JSON, REPORT_MD, runResurrection } from "../../src/pipeline/pipeline.js";
import { DISCLAIMER, fromJson } from "../../src/report/report.js";
import { FixturePackageSource } from "../doubles/fixture-package-source.js";

const FIXTURE = path.resolve(__dirname, "..", "fixtures", "cjs-broken-patch");

let tmp: string;

beforeEach(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), "reanimator-e2e-"));
});

afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

describe("cjs-broken-patch end to end", () => {
  it("stops at patch and lists the export the ESM wrapper misses", { timeout: 240_000 }, async () => {
    const deps = { ...defaultDeps(), packages: new FixturePackageSource(FIXTURE) };
    const { report, jobDir } = await runResurrection(
      { packageSpec: "cjs-broken-patch", outDir: path.join(tmp, "out"), seed: 20240607, runs: 20 },
      deps,
    );

    expect(report.verdict).toBe("fail");
    expect(report.stoppedAt?.step).toBe("patch");
    expect(report.stoppedAt?.reason).toMatch(/missing exports/i);
    // The computed name is "broken" followed by a lone surrogate; the plain export is not missing.
    expect(report.stoppedAt?.reason).toContain("broken");
    expect(report.stoppedAt?.reason).not.toMatch(/\binc\b/);
    expect(report.functionsCompared).toBe(0);
    expect(report.disclaimer).toBe(DISCLAIMER);

    const jsonText = await readFile(path.join(jobDir, REPORT_JSON), "utf8");
    const json = fromJson(jsonText);
    expect(json.verdict).toBe("fail");
    expect(json.stoppedAt?.step).toBe("patch");
    expect(json.stoppedAt?.reason).toContain("broken");
    expect(jsonText).toContain(DISCLAIMER);

    const md = await readFile(path.join(jobDir, REPORT_MD), "utf8");
    expect(md).toContain("Stopped at step: patch");
    expect(md).toContain("broken");
    expect(md).toContain(DISCLAIMER);
  });
});
