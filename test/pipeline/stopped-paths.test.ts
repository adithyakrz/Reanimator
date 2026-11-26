import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NoTestableExportsError, PackageNotFoundError, type Analyzer } from "../../src/analyzer/analyzer.js";
import type { BehaviorSpec } from "../../src/analyzer/behavior-spec.js";
import { NpmPackageNotFoundError, type PackageSource } from "../../src/package/package-source.js";
import type { Patcher, PatchResult } from "../../src/patcher/patcher.js";
import { REPORT_JSON, REPORT_MD, runResurrection, type JobEvent, type PipelineDeps } from "../../src/pipeline/pipeline.js";
import type { Prover } from "../../src/prover/prover.js";
import { DISCLAIMER, type EquivalenceReport, type StepName } from "../../src/report/report.js";
import type { GeneratedArtifacts, TestGenerator } from "../../src/testgen/test-generator.js";
import { FakeSandbox } from "../doubles/fake-sandbox.js";
import { FixturePackageSource } from "../doubles/fixture-package-source.js";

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
  tmp = await mkdtemp(path.join(os.tmpdir(), "reanimator-stopped-"));
  fixtureDir = path.join(tmp, "fixture");
  outDir = path.join(tmp, "out");
  await mkdir(fixtureDir, { recursive: true });
  await writeFile(path.join(fixtureDir, "package.json"), JSON.stringify({ name: "demo-pkg", version: "1.2.3" }));
});

afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

interface Overrides {
  packages?: PackageSource;
  analyze?: Analyzer["analyze"];
  generate?: TestGenerator["generate"];
  patch?: Patcher["patch"];
}

function makeDeps(o: Overrides = {}): PipelineDeps {
  return {
    sandbox: new FakeSandbox(),
    packages: o.packages ?? new FixturePackageSource(fixtureDir),
    analyzer: { analyze: o.analyze ?? (async () => SPEC) },
    testGenerator: { generate: o.generate ?? (async () => okArtifacts) },
    patcher: { patch: o.patch ?? unreachable("patcher") },
    prover: { prove: unreachable("prover") } as Prover,
    random: () => 0.5,
    now: () => new Date("2025-10-31T12:00:00.000Z"),
  };
}

async function expectStopped(deps: PipelineDeps, step: StepName, reasonPart: RegExp): Promise<void> {
  const events: JobEvent[] = [];
  const { report, jobDir } = await runResurrection(
    { packageSpec: "demo-pkg", outDir, onEvent: (e) => events.push(e) },
    deps,
  );

  const json = await readFile(path.join(jobDir, REPORT_JSON), "utf8");
  const md = await readFile(path.join(jobDir, REPORT_MD), "utf8");
  const onDisk = JSON.parse(json) as EquivalenceReport;

  for (const r of [report, onDisk]) {
    expect(r.verdict).toBe("fail");
    expect(r.stoppedAt?.step).toBe(step);
    expect(r.stoppedAt?.reason).toMatch(reasonPart);
    expect(r.stoppedAt?.reason.length).toBeGreaterThan(0);
    expect(r.disclaimer).toBe(DISCLAIMER);
  }
  expect(json).toContain(DISCLAIMER);
  expect(md).toContain(DISCLAIMER);
  expect(md).toContain(`Stopped at step: ${step}`);
  expect(events.some((e) => e.type === "step" && e.step === step && e.status === "failed")).toBe(true);
  expect(events.at(-1)).toMatchObject({ type: "done", verdict: "fail" });
}

describe("runResurrection stopped paths", () => {
  it("stops at analyze when the package is not found (3.6)", async () => {
    const packages: PackageSource = {
      acquire: async (spec) => {
        throw new NpmPackageNotFoundError(spec);
      },
    };
    await expectStopped(makeDeps({ packages }), "analyze", /not found/i);
  });

  it("stops at analyze when the analyzer reports the package missing (3.6)", async () => {
    const analyze = async (): Promise<BehaviorSpec> => {
      throw new PackageNotFoundError("demo-pkg");
    };
    await expectStopped(makeDeps({ analyze }), "analyze", /not found/i);
  });

  it("stops at analyze when there are no testable exports (3.7)", async () => {
    const analyze = async (): Promise<BehaviorSpec> => {
      throw new NoTestableExportsError("demo-pkg");
    };
    await expectStopped(makeDeps({ analyze }), "analyze", /no testable exports/i);
  });

  it("stops at test when generated tests do not compile (4.6)", async () => {
    const generate = async (): Promise<GeneratedArtifacts> => ({
      ...okArtifacts,
      compileDiagnostics: [{ file: "tests/add.property.ts", line: 3, column: 1, message: "TS2304: bad" }] as never,
    });
    await expectStopped(makeDeps({ generate }), "test", /do not compile.*add\.property\.ts/);
  });

  it("stops at patch when the package is already dual (5.6)", async () => {
    const patch = async (): Promise<PatchResult> => ({ status: "no-patch", reason: "already-dual" });
    await expectStopped(makeDeps({ patch }), "patch", /already dual/i);
  });

  it("stops at patch when the ESM entry point is missing exports (5.7)", async () => {
    const patch = async (): Promise<PatchResult> => ({
      status: "failed",
      reason: "missing-exports",
      missingNames: ["add", "sub"],
    });
    await expectStopped(makeDeps({ patch }), "patch", /missing exports: add, sub/);
  });
});
