import { writeFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { BehaviorSpec } from "../../src/analyzer/behavior-spec.js";
import { createPatcher, type PatchResult } from "../../src/patcher/patcher.js";
import { runResurrection, type JobEvent, type PipelineDeps } from "../../src/pipeline/pipeline.js";
import type { Prover } from "../../src/prover/prover.js";
import { withIgnoreScripts, type NpmResult } from "../../src/sandbox/sandbox.js";
import { FakeSandbox } from "../doubles/fake-sandbox.js";
import { FixturePackageSource } from "../doubles/fixture-package-source.js";

const SPEC: BehaviorSpec = {
  schemaVersion: 1,
  package: { name: "demo-pkg", version: "1.2.3" },
  moduleFormat: "commonjs",
  functions: [{ name: "add", moduleFormat: "commonjs", parameters: [], returnType: { type: { kind: "number" }, provenance: "inferred" } }],
};

const LISTING = { names: ["add"], functionNames: ["add"], hasDefault: false, defaultIsFunction: false };

let tmp: string;
let fixtureDir: string;

beforeEach(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), "reanimator-deliverable-"));
  fixtureDir = path.join(tmp, "fixture");
  await mkdir(fixtureDir, { recursive: true });
  const pkg = { name: "demo-pkg", version: "1.2.3", main: "index.js", types: "index.d.ts" };
  await writeFile(path.join(fixtureDir, "package.json"), JSON.stringify(pkg, null, 2) + "\n");
  await writeFile(path.join(fixtureDir, "index.js"), "exports.add = (a, b) => a + b;\n");
});

afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

function fakePack(files = ["package.json", "esm/index.mjs", "index.js"]) {
  return (args: string[], cwd: string): NpmResult => {
    const destination = path.resolve(cwd, args[args.indexOf("--pack-destination") + 1]!);
    writeFileSync(path.join(destination, "demo-pkg-1.2.3.tgz"), "tarball bytes");
    const stdout = JSON.stringify([{ filename: "demo-pkg-1.2.3.tgz", files: files.map((p) => ({ path: p })) }]);
    return { exitCode: 0, stdout, stderr: "", terminatedBy: "completed" };
  };
}

function makeDeps(sandbox: FakeSandbox, patch?: () => Promise<PatchResult>): { deps: PipelineDeps; proved: () => number } {
  let proves = 0;
  const prover: Prover = {
    async prove() {
      proves++;
      return { properties: [], excludedFunctions: [] };
    },
  };
  const deps: PipelineDeps = {
    sandbox,
    packages: new FixturePackageSource(fixtureDir),
    analyzer: { analyze: async () => SPEC },
    testGenerator: { generate: async () => ({ generatorsFile: "", generators: [], propertyFiles: [], seed: 1, compileDiagnostics: [] }) },
    patcher: patch === undefined ? createPatcher() : { patch },
    prover,
    random: () => 0.5,
    now: () => new Date("2025-10-31T12:00:00.000Z"),
  };
  return { deps, proved: () => proves };
}

async function run(deps: PipelineDeps) {
  const events: JobEvent[] = [];
  const result = await runResurrection({ packageSpec: "demo-pkg", outDir: path.join(tmp, "out"), onEvent: (e) => events.push(e) }, deps);
  return { ...result, events };
}

const patchLogs = (events: JobEvent[], level: string): string[] =>
  events.flatMap((e) => (e.type === "log" && e.step === "patch" && e.level === level ? [e.message] : []));

describe("patched package deliverable", () => {
  it("packs the patched package root through Sandbox.runNpm and writes patch.diff", async () => {
    const sandbox = new FakeSandbox({ exports: LISTING, npm: fakePack() });
    const { deps } = makeDeps(sandbox);
    const { jobDir, deliverable, events } = await run(deps);

    expect(sandbox.npmCalls).toHaveLength(1);
    const { args, cwd } = sandbox.npmCalls[0]!;
    expect(args.slice(0, 2)).toEqual(["pack", "--json"]);
    expect(args).toContain("--pack-destination");
    expect(args.join(" ")).not.toContain("\\");
    expect(withIgnoreScripts(args)).toContain("--ignore-scripts");
    expect(cwd).toBe(path.join(jobDir, "patched", "node_modules", "demo-pkg"));
    expect(path.resolve(cwd, args[3]!)).toBe(jobDir);

    const tarball = path.join(jobDir, "demo-pkg-1.2.3-reanimated.tgz");
    expect(deliverable?.tarball).toEqual({ file: "demo-pkg-1.2.3-reanimated.tgz", path: tarball, bytes: (await stat(tarball)).size });
    await expect(stat(path.join(jobDir, "demo-pkg-1.2.3.tgz"))).rejects.toThrow();
    expect(deliverable?.packageRoot).toBe("patched/node_modules/demo-pkg");
    expect(deliverable?.summary).toEqual({ added: ["esm/index.mjs"], modified: ["package.json"], removed: [] });
    expect(deliverable?.typesCondition).toBe(true);
    expect(deliverable?.unavailableReason).toBeUndefined();

    const diff = await readFile(path.join(jobDir, "patch.diff"), "utf8");
    expect(deliverable?.diff).toMatchObject({ file: "patch.diff", bytes: Buffer.byteLength(diff) });
    expect(diff).toContain("--- /dev/null\n+++ b/esm/index.mjs\n@@ -0,0 +1,");
    expect(diff).toContain("--- a/package.json\n+++ b/package.json\n@@ ");
    expect(diff).toContain('+      "types": "./index.d.ts",\n+      "import": "./esm/index.mjs",');
    expect(diff).not.toContain("node_modules/");
    expect(patchLogs(events, "warn")).toEqual([]);
    expect(patchLogs(events, "info").some((m) => m.includes("demo-pkg-1.2.3-reanimated.tgz"))).toBe(true);
  });

  it("overwrites a tarball left by an earlier run", async () => {
    const sandbox = new FakeSandbox({ exports: LISTING, npm: fakePack() });
    const first = await run(makeDeps(sandbox).deps);
    const second = await run(makeDeps(sandbox).deps);
    expect(second.deliverable?.tarball?.path).toBe(first.deliverable?.tarball?.path);
    expect(await readFile(second.deliverable!.tarball!.path, "utf8")).toBe("tarball bytes");
  });

  it("logs a warning and still proves when packing fails", async () => {
    const sandbox = new FakeSandbox({ exports: LISTING, npm: { exitCode: 1, stdout: "", stderr: "npm ERR! code EPACK\nmore", terminatedBy: "completed" } });
    const { deps, proved } = makeDeps(sandbox);
    const { deliverable, events, report } = await run(deps);
    expect(proved()).toBe(1);
    expect(report.stoppedAt).toBeNull();
    expect(patchLogs(events, "warn")).toEqual(["Packing the patched package failed: npm ERR! code EPACK"]);
    expect(deliverable?.tarball).toBeNull();
    expect(deliverable?.diff).not.toBeNull();
    expect(deliverable?.unavailableReason).toBe("Packing the patched package failed: npm ERR! code EPACK");
    expect(events.some((e) => e.type === "step" && e.step === "patch" && e.status === "succeeded")).toBe(true);
  });

  it("treats a tarball without the ESM entry as a packing failure", async () => {
    const sandbox = new FakeSandbox({ exports: LISTING, npm: fakePack(["package.json", "index.js"]) });
    const { deliverable, events } = await run(makeDeps(sandbox).deps);
    expect(deliverable?.tarball).toBeNull();
    expect(patchLogs(events, "warn")[0]).toMatch(/^Packing the patched package failed: .*missing esm\/index\.mjs/);
  });

  it("produces no deliverable when the run stops at Patch", async () => {
    const sandbox = new FakeSandbox({ exports: LISTING, npm: fakePack() });
    const { deps, proved } = makeDeps(sandbox, async () => ({ status: "no-patch", reason: "already-dual" }));
    const { deliverable, report } = await run(deps);
    expect(deliverable).toBeNull();
    expect(report.stoppedAt?.step).toBe("patch");
    expect(sandbox.npmCalls).toHaveLength(0);
    expect(proved()).toBe(0);
  });
});
