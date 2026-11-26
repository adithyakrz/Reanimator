import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { defaultDeps, REPORT_JSON, REPORT_MD, runResurrection } from "../../src/pipeline/pipeline.js";
import { fromJson } from "../../src/report/report.js";
import { FixturePackageSource } from "../doubles/fixture-package-source.js";

const FIXTURE = path.resolve(__dirname, "..", "fixtures", "cjs-exit");

let tmp: string;

beforeEach(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), "reanimator-e2e-"));
});

afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

describe("cjs-exit end to end", () => {
  it("records process.exit(7) calls as crashes and the host keeps running to a report", { timeout: 240_000 }, async () => {
    const deps = { ...defaultDeps(), packages: new FixturePackageSource(FIXTURE) };
    const { report, jobDir } = await runResurrection(
      { packageSpec: "cjs-exit", outDir: path.join(tmp, "out"), seed: 20240607, runs: 20 },
      deps,
    );

    // The host survived the child exits: the pipeline ran to completion and wrote a report.
    expect(report.stoppedAt).toBeNull();
    expect(report.functionsCompared).toBeGreaterThanOrEqual(1);
    const check = report.properties.find((p) => p.name.startsWith("check:"));
    expect(check).toBeDefined();
    // Every case ran, including those after a crashing call.
    expect(check!.casesRun).toBe(20);
    // Original and patched crash identically, so crashes are not mismatches or timeouts.
    expect(check!.mismatches).toBe(0);
    expect(check!.timeouts).toBe(0);
    expect(report.verdict).toBe("pass");

    const json = fromJson(await readFile(path.join(jobDir, REPORT_JSON), "utf8"));
    expect(json.verdict).toBe("pass");
    const md = await readFile(path.join(jobDir, REPORT_MD), "utf8");
    expect(md.length).toBeGreaterThan(0);
  });
});
