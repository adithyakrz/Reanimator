import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { defaultDeps, REPORT_JSON, REPORT_MD, runResurrection } from "../../src/pipeline/pipeline.js";
import { DISCLAIMER, fromJson } from "../../src/report/report.js";
import { FixturePackageSource } from "../doubles/fixture-package-source.js";

const FIXTURE = path.resolve(__dirname, "..", "fixtures", "cjs-pure");
const SEED = 20240607;

let tmp: string;

beforeEach(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), "reanimator-e2e-"));
});

afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

function run(outName: string) {
  const deps = { ...defaultDeps(), packages: new FixturePackageSource(FIXTURE) };
  return runResurrection(
    { packageSpec: "cjs-pure", outDir: path.join(tmp, outName), seed: SEED, runs: 20 },
    deps,
  );
}

describe("cjs-pure end to end", () => {
  it("passes, writes both reports, and is repeatable for the same seed", { timeout: 240_000 }, async () => {
    const first = await run("a");
    expect(first.report.verdict).toBe("pass");
    expect(first.report.functionsCompared).toBeGreaterThanOrEqual(1);

    const json = fromJson(await readFile(path.join(first.jobDir, REPORT_JSON), "utf8"));
    expect(json.verdict).toBe("pass");
    expect(json.functionsCompared).toBeGreaterThanOrEqual(1);
    const md = await readFile(path.join(first.jobDir, REPORT_MD), "utf8");
    expect(md).toContain(DISCLAIMER);

    const tarball = first.deliverable?.tarball;
    expect(tarball?.file).toBe("cjs-pure-1.0.0-reanimated.tgz");
    const listing = execFileSync("tar", ["-tzf", tarball!.file], { cwd: first.jobDir, encoding: "utf8" });
    expect(listing.split(/\r?\n/)).toEqual(expect.arrayContaining(["package/package.json", "package/esm/index.mjs"]));
    const packedManifest = JSON.parse(execFileSync("tar", ["-xzOf", tarball!.file, "package/package.json"], { cwd: first.jobDir, encoding: "utf8" }));
    expect(Object.keys(packedManifest.exports["."])).toEqual(["types", "import", "require"]);
    expect(await readFile(path.join(first.jobDir, "patch.diff"), "utf8")).toContain("+++ b/esm/index.mjs");

    const second = await run("b");
    expect(second.report.verdict).toBe("pass");
    expect(second.report.properties).toEqual(first.report.properties);
  });
});
