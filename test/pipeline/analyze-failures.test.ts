import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Analyzer } from "../../src/analyzer/analyzer.js";
import { defaultDeps, REPORT_JSON, REPORT_MD, runResurrection, type JobEvent, type PipelineDeps } from "../../src/pipeline/pipeline.js";
import { DISCLAIMER, fromJson, MAX_STOP_DETAIL } from "../../src/report/report.js";
import { FakeSandbox } from "../doubles/fake-sandbox.js";
import { FixturePackageSource } from "../doubles/fixture-package-source.js";

let tmp: string;

beforeEach(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), "reanimator-analyze-fail-"));
});

afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

async function fixture(files: Record<string, string>): Promise<string> {
  const dir = path.join(tmp, "fixture");
  for (const [rel, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
    await writeFile(path.join(dir, rel), text);
  }
  return dir;
}

async function run(deps: PipelineDeps, name: string) {
  const events: JobEvent[] = [];
  const result = await runResurrection({ packageSpec: name, outDir: path.join(tmp, "out"), seed: 1, runs: 5, onEvent: (e) => events.push(e) }, deps);
  const json = fromJson(await readFile(path.join(result.jobDir, REPORT_JSON), "utf8"));
  const md = await readFile(path.join(result.jobDir, REPORT_MD), "utf8");
  const failed = events.find((e) => e.type === "step" && e.status === "failed");
  return { ...result, json, md, failed, events };
}

describe("Analyze failures become a stopped report", () => {
  it("stops at analyze with code native-addon when the compiled binding is missing", { timeout: 60_000 }, async () => {
    const dir = await fixture({
      "package.json": JSON.stringify({ name: "native-demo", version: "1.0.0", main: "index.js", gypfile: true }),
      "binding.gyp": "{ 'targets': [] }",
      "index.js": "module.exports = require('./build/Release/addon.node');\n",
    });
    const { report, json, md, failed, events } = await run({ ...defaultDeps(), packages: new FixturePackageSource(dir) }, "native-demo");
    for (const r of [report, json]) {
      expect(r.verdict).toBe("fail");
      expect(r.functionsCompared).toBe(0);
      expect(r.stoppedAt).toMatchObject({ step: "analyze", code: "native-addon" });
      expect(r.stoppedAt?.reason).toMatch(/native code/);
      expect(r.stoppedAt?.detail).toMatch(/addon\.node/);
      expect(r.disclaimer).toBe(DISCLAIMER);
    }
    expect(failed).toMatchObject({ step: "analyze", code: "native-addon" });
    expect((failed as { detail?: string }).detail).toMatch(/addon\.node/);
    expect(events.some((e) => e.type === "error")).toBe(false);
    expect(md).toContain("Stop code: native-addon");
    expect(md).toContain("## Technical details");
  });

  it("stops at analyze with code load-failed and the raw error (stack included) as detail", { timeout: 60_000 }, async () => {
    const dir = await fixture({
      "package.json": JSON.stringify({ name: "throws-on-load", version: "2.0.0", main: "index.js" }),
      "index.js": "throw new TypeError('boom at load time');\n",
    });
    const { report, failed } = await run({ ...defaultDeps(), packages: new FixturePackageSource(dir) }, "throws-on-load");
    expect(report.stoppedAt).toMatchObject({
      step: "analyze",
      code: "load-failed",
      reason: "The package could not be loaded in the sandbox, so its exports could not be read.",
    });
    expect(report.stoppedAt?.detail).toMatch(/TypeError: boom at load time\n\s+at /);
    expect(report.stoppedAt!.detail!.length).toBeLessThanOrEqual(MAX_STOP_DETAIL);
    expect(failed).toMatchObject({ code: "load-failed" });
  });

  it("stops at analyze with code esm-only for a vite-like package without loading it", async () => {
    const dir = await fixture({
      "package.json": JSON.stringify({ name: "vite-like", version: "8.4.0", type: "module", exports: { ".": "./dist/node/index.js" } }),
      "dist/node/index.js": "export const createServer = () => 1;\n",
    });
    const sandbox = new FakeSandbox();
    const { report } = await run({ ...defaultDeps(), sandbox, packages: new FixturePackageSource(dir) }, "vite-like");
    expect(report.stoppedAt).toMatchObject({ step: "analyze", code: "esm-only" });
    expect(sandbox.listExportsCalls).toEqual([]);
  });

  it("keeps internal Reanimator errors as an error event without a report", async () => {
    const dir = await fixture({ "package.json": JSON.stringify({ name: "fine", version: "1.0.0" }) });
    const analyzer: Analyzer = {
      analyze: async () => {
        throw new RangeError("internal bug in the analyzer");
      },
    };
    const deps = { ...defaultDeps(), sandbox: new FakeSandbox(), analyzer, packages: new FixturePackageSource(dir) };
    const events: JobEvent[] = [];
    const outDir = path.join(tmp, "out");
    await expect(runResurrection({ packageSpec: "fine", outDir, onEvent: (e) => events.push(e) }, deps)).rejects.toThrow("internal bug");
    const error = events.find((e) => e.type === "error") as Extract<JobEvent, { type: "error" }>;
    expect(error.message).toBe("internal bug in the analyzer");
    expect(error.detail).toMatch(/^RangeError: internal bug in the analyzer\n\s+at /);
    expect(events.some((e) => e.type === "done")).toBe(false);
    await expect(access(path.join(outDir, "fine-1.0.0", REPORT_JSON))).rejects.toThrow();
  });
});
