import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { BehaviorSpec } from "../../src/analyzer/behavior-spec.js";
import type { PackageSource } from "../../src/package/package-source.js";
import type { PatchResult } from "../../src/patcher/patcher.js";
import { defaultDeps, runResurrection, type JobEvent, type PipelineDeps } from "../../src/pipeline/pipeline.js";
import type { Prover } from "../../src/prover/prover.js";
import type { GeneratedArtifacts } from "../../src/testgen/test-generator.js";
import { FakeSandbox } from "../doubles/fake-sandbox.js";
import { FixturePackageSource } from "../doubles/fixture-package-source.js";

type LogEvent = Extract<JobEvent, { type: "log" }>;

const SEED = 20240607;
const SLOW = { timeout: 240_000 };

const SPEC: BehaviorSpec = {
  schemaVersion: 1,
  package: { name: "demo-pkg", version: "1.2.3" },
  moduleFormat: "commonjs",
  functions: [
    {
      name: "add",
      moduleFormat: "commonjs",
      parameters: [{ name: "a", slot: { type: { kind: "number" }, provenance: "inferred" } }],
      returnType: { type: { kind: "number" }, provenance: "inferred" },
    },
  ],
};

const okArtifacts: GeneratedArtifacts = {
  generatorsFile: "generators.ts",
  generators: [],
  propertyFiles: [],
  seed: 1,
  compileDiagnostics: [],
};

const unreachable = (what: string) => async (): Promise<never> => {
  throw new Error(`${what} must not run on this path`);
};

let tmp: string;
let fixtureDir: string;
let outDir: string;

beforeEach(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), "reanimator-logs-"));
  fixtureDir = path.join(tmp, "fixture");
  outDir = path.join(tmp, "out");
  await mkdir(fixtureDir, { recursive: true });
  await writeFile(path.join(fixtureDir, "package.json"), JSON.stringify({ name: "demo-pkg", version: "1.2.3" }));
});

afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

function fakeDeps(o: { generate?: () => Promise<GeneratedArtifacts>; patch?: () => Promise<PatchResult> }): PipelineDeps {
  const packages: PackageSource = new FixturePackageSource(fixtureDir);
  return {
    sandbox: new FakeSandbox(),
    packages,
    analyzer: { analyze: async () => SPEC },
    testGenerator: { generate: o.generate ?? (async () => okArtifacts) },
    patcher: { patch: o.patch ?? unreachable("patcher") },
    prover: { prove: unreachable("prover") } as Prover,
    random: () => 0.5,
    now: () => new Date("2025-10-31T12:00:00.000Z"),
  };
}

async function collect(
  packageSpec: string,
  deps: PipelineDeps,
  extra: { seed?: number; runs?: number } = {},
) {
  const events: JobEvent[] = [];
  const result = await runResurrection({ packageSpec, outDir, onEvent: (e) => events.push(e), ...extra }, deps);
  return { ...result, events };
}

function fixtureDeps(name: string): PipelineDeps {
  return { ...defaultDeps(), packages: new FixturePackageSource(path.resolve(__dirname, "..", "fixtures", name)) };
}

const logs = (events: JobEvent[]): LogEvent[] => events.filter((e): e is LogEvent => e.type === "log");
const withoutLogs = (events: JobEvent[]): JobEvent[] => events.filter((e) => e.type !== "log");
const stepTrail = (events: JobEvent[]): string[] =>
  withoutLogs(events).map((e) => (e.type === "step" ? `${e.step}:${e.status}` : e.type));

describe("pipeline log events", () => {
  it("logs the stop before the failed step event at test (16.4, 16.6)", async () => {
    const generate = async (): Promise<GeneratedArtifacts> => ({
      ...okArtifacts,
      compileDiagnostics: [{ file: "tests/add.property.ts", line: 3, column: 1, message: "TS2304: bad" }] as never,
    });
    const { events } = await collect("demo-pkg", fakeDeps({ generate }));

    const stopIndex = events.findIndex((e) => e.type === "log" && /^Stopped at test:/.test(e.message));
    const failedIndex = events.findIndex((e) => e.type === "step" && e.step === "test" && e.status === "failed");
    expect(stopIndex).toBeGreaterThan(-1);
    expect(stopIndex).toBeLessThan(failedIndex);
    expect(events[stopIndex]).toMatchObject({ type: "log", step: "test", level: "error" });
    expect(stepTrail(events)).toEqual([
      "analyze:running",
      "analyze:succeeded",
      "test:running",
      "test:failed",
      "done",
    ]);
  });

  it("logs the stop before the failed step event at patch with real values (16.2, 16.4)", async () => {
    const patch = async (): Promise<PatchResult> => ({ status: "no-patch", reason: "already-dual" });
    const { events } = await collect("demo-pkg", fakeDeps({ patch }));
    const all = logs(events);

    expect(all[0]).toMatchObject({ step: "analyze", level: "info" });
    expect(all[0]!.message).toContain("demo-pkg@1.2.3");
    expect(all.find((l) => l.step === "analyze" && /exported function/.test(l.message))!.message).toContain(
      "1 exported function (commonjs): add",
    );
    expect(all.find((l) => l.step === "test")!.message).toContain("0 property tests");

    const stopIndex = events.findIndex((e) => e.type === "log" && /^Stopped at patch:/.test(e.message));
    const failedIndex = events.findIndex((e) => e.type === "step" && e.step === "patch" && e.status === "failed");
    expect(stopIndex).toBeGreaterThan(-1);
    expect(stopIndex).toBeLessThan(failedIndex);
    expect(stepTrail(events)).toEqual([
      "analyze:running",
      "analyze:succeeded",
      "test:running",
      "test:succeeded",
      "patch:running",
      "patch:failed",
      "done",
    ]);
  });

  it("carries version, function count, property count, patch counts, per-property counts, and verdict for cjs-pure (16.2, 16.6)", SLOW, async () => {
    const { events, report } = await collect("cjs-pure", fixtureDeps("cjs-pure"), { seed: SEED, runs: 20 });
    const all = logs(events);
    const messages = (step: string) => all.filter((l) => l.step === step).map((l) => l.message);

    expect(messages("analyze")[0]).toContain(`@${report.package.version}`);
    expect(messages("analyze")[1]).toMatch(new RegExp(`Found ${report.functionsTotal} exported function`));
    expect(messages("test")[0]).toMatch(/Generated \d+ property tests? and \d+ input generators? \(seed 20240607, 20 cases each\)/);
    expect(messages("patch")[0]).toMatch(/Patched: \d+ files added, \d+ modified, \d+ removed\./);

    for (const property of report.properties) {
      const line = messages("prove").find((m) => m.startsWith(`${property.functionName}:`));
      expect(line).toBeDefined();
      expect(line).toContain(`${property.casesRun} case`);
      expect(line).toContain(`${property.mismatches} mismatch`);
      expect(line).toContain(`${property.timeouts} timeout`);
    }
    expect(messages("prove").at(-1)).toBe(
      `Verdict: pass. Functions compared: ${report.functionsCompared} of ${report.functionsTotal}.`,
    );
    expect(all.at(-1)).toMatchObject({ level: "info" });
  });

  it("logs the excluded function and an inconclusive verdict for cjs-flaky (16.2)", SLOW, async () => {
    const { events, report } = await collect("cjs-flaky", fixtureDeps("cjs-flaky"), { seed: SEED, runs: 20 });
    const prove = logs(events).filter((l) => l.step === "prove");
    const excluded = report.excludedFunctions[0]!;

    expect(prove[0]).toMatchObject({ level: "warn" });
    expect(prove[0]!.message).toContain(`Excluded ${excluded.functionName} from the comparison`);
    expect(prove.at(-1)).toMatchObject({ level: "warn" });
    expect(prove.at(-1)!.message).toBe("Verdict: inconclusive. Functions compared: 0 of 1.");
  });

  it("stops the dual fixture at patch with the stop logged first, and filtering logs leaves the old sequence (16.4, 16.6, 16.14)", SLOW, async () => {
    const { events } = await collect("dual", fixtureDeps("dual"), { seed: SEED, runs: 20 });
    const stopIndex = events.findIndex((e) => e.type === "log" && /^Stopped at patch:.*already dual/i.test(e.message));
    const failedIndex = events.findIndex((e) => e.type === "step" && e.step === "patch" && e.status === "failed");

    expect(stopIndex).toBeGreaterThan(-1);
    expect(stopIndex).toBeLessThan(failedIndex);
    expect(stepTrail(events)).toEqual([
      "analyze:running",
      "analyze:succeeded",
      "test:running",
      "test:succeeded",
      "patch:running",
      "patch:failed",
      "done",
    ]);
  });

  it("filtering log events leaves the full old step sequence for cjs-pure (16.6, 16.14)", SLOW, async () => {
    const { events } = await collect("cjs-pure", fixtureDeps("cjs-pure"), { seed: SEED, runs: 20 });

    expect(stepTrail(events)).toEqual([
      "analyze:running",
      "analyze:succeeded",
      "test:running",
      "test:succeeded",
      "patch:running",
      "patch:succeeded",
      "prove:running",
      "prove:succeeded",
      "done",
    ]);
    expect(logs(events).length).toBeGreaterThan(0);
  });
});
