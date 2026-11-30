import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createAnalyzer, listedCallStyle, withCallStyles } from "../../src/analyzer/analyzer.js";
import {
  callStyleOf,
  parseBehaviorSpec,
  serializeBehaviorSpec,
  BehaviorSpecParseError,
  type BehaviorSpec,
  type ExportedFunctionSpec,
} from "../../src/analyzer/behavior-spec.js";
import { humanSummary } from "../../src/cli/cli.js";
import type { AcquiredPackage } from "../../src/package/package-source.js";
import { constructorsCalledWithNew, createProver } from "../../src/prover/prover.js";
import { buildReport, fromJson, toJson, toMarkdown } from "../../src/report/report.js";
import { createSandbox, type ExportListing } from "../../src/sandbox/sandbox.js";
import { FakeSandbox } from "../doubles/fake-sandbox.js";
import { FixturePackageSource } from "../doubles/fixture-package-source.js";

let root: string;
beforeAll(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "reanimator-callstyle-"));
});
afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

const fn = (name: string, callStyle?: ExportedFunctionSpec["callStyle"]): ExportedFunctionSpec => ({
  name,
  moduleFormat: "commonjs",
  parameters: [{ name: "x", slot: { type: { kind: "number" }, provenance: "declared" } }],
  returnType: { type: { kind: "unknown" }, provenance: "unknown" },
  ...(callStyle === undefined ? {} : { callStyle }),
});

const specOf = (functions: ExportedFunctionSpec[]): BehaviorSpec => ({
  schemaVersion: 1,
  package: { name: "pkg", version: "1.0.0" },
  moduleFormat: "commonjs",
  functions,
});

describe("Analyzer call styles", () => {
  it("stores the original's call style per function in behavior-spec.json", async () => {
    const fixture = path.join(root, "fixture");
    await mkdir(fixture, { recursive: true });
    await writeFile(path.join(fixture, "package.json"), JSON.stringify({ name: "fixture-pkg", version: "1.0.0", main: "index.js" }));
    await writeFile(
      path.join(fixture, "index.js"),
      "function Ctor(a) { this.a = a; }\nfunction plain(x) { return x; }\nmodule.exports = { Ctor, plain };\n",
    );
    const pkg = await new FixturePackageSource(fixture).acquire({ name: "fixture-pkg" }, path.join(root, "install"));
    const out = path.join(root, "out");
    const spec = await createAnalyzer().analyze(pkg, out, createSandbox());
    const styles = Object.fromEntries(spec.functions.map((f) => [f.name, f.callStyle]));
    expect(styles).toEqual({ Ctor: "construct", plain: "call" });
    const written = parseBehaviorSpec(await readFile(path.join(out, "behavior-spec.json"), "utf8"));
    expect(written.functions.map((f) => f.callStyle)).toEqual(spec.functions.map((f) => f.callStyle));
  });

  it("defaults to call when the listing has no call styles or only inherited keys", () => {
    const bare: ExportListing = { names: ["constructor"], functionNames: ["constructor"], hasDefault: false, defaultIsFunction: false };
    expect(listedCallStyle(bare, "constructor")).toBe("call");
    expect(listedCallStyle({ ...bare, callStyles: {} }, "constructor")).toBe("call");
    expect(withCallStyles([fn("A")], { ...bare, callStyles: { A: "construct" } })[0]!.callStyle).toBe("construct");
  });
});

describe("Behavior spec call style", () => {
  it("reads specs written before callStyle existed as call", () => {
    const old = parseBehaviorSpec(serializeBehaviorSpec(specOf([fn("f")])));
    expect(old.functions[0]!.callStyle).toBeUndefined();
    expect(callStyleOf(old.functions[0]!)).toBe("call");
  });
  it("round-trips a stored call style and rejects an unknown one", () => {
    const spec = specOf([fn("Ctor", "construct"), fn("f", "call")]);
    expect(parseBehaviorSpec(serializeBehaviorSpec(spec))).toEqual(spec);
    const bad = JSON.stringify(specOf([{ ...fn("f"), callStyle: "apply" as never }]));
    expect(() => parseBehaviorSpec(bad)).toThrow(BehaviorSpecParseError);
  });
});

describe("Prover call style", () => {
  async function makePkg(name: string, json: object): Promise<AcquiredPackage> {
    const installRoot = path.join(root, name);
    const packageDir = path.join(installRoot, "node_modules", "pkg");
    await mkdir(packageDir, { recursive: true });
    await writeFile(path.join(packageDir, "package.json"), JSON.stringify(json));
    return { name: "pkg", version: "1.0.0", installRoot, packageDir };
  }

  it("passes the spec's call style to original A and B, patched CJS and patched ESM", async () => {
    const original = await makePkg("orig", { name: "pkg", version: "1.0.0", main: "index.js" });
    const patched = await makePkg("patched", {
      name: "pkg",
      version: "1.0.1",
      exports: { ".": { import: "./index.mjs", require: "./index.cjs" } },
    });
    const spec = specOf([fn("Ctor", "construct"), fn("plain", "call"), fn("legacy")]);
    const sandbox = new FakeSandbox();
    await createProver().prove({ spec, original, patched, options: { seed: 1, runs: 3 } }, sandbox);
    const stylesFor = (name: string) => sandbox.calls.flatMap((c, i) => (c.fnName === name ? [sandbox.callStyles[i]] : []));
    expect(stylesFor("Ctor")).toEqual(["construct", "construct", "construct", "construct"]);
    expect(stylesFor("plain")).toEqual(["call", "call", "call", "call"]);
    expect(stylesFor("legacy")).toEqual(["call", "call", "call", "call"]);
    expect(constructorsCalledWithNew(spec)).toEqual(["Ctor"]);
  });
});

describe("Report and CLI call style transparency", () => {
  const input = {
    package: { name: "pkg", version: "1.0.0" },
    generatedAt: "2025-01-01T00:00:00.000Z",
    seed: 1,
    seedSource: "user" as const,
    casesPerProperty: 10,
    functionsTotal: 0,
    functionsCompared: 0,
    properties: [],
    excludedFunctions: [],
  };

  it("records constructors called with new and says so in Markdown and the CLI summary", () => {
    const report = buildReport({ ...input, calledWithNew: ["Linter", "Replacement"] });
    expect(report.callStyles).toEqual({ construct: ["Linter", "Replacement"] });
    expect(fromJson(toJson(report))).toEqual(report);
    expect(toMarkdown(report)).toContain("Constructors were called with new: Linter, Replacement");
    expect(humanSummary(report, "out")).toContain("Called with new: 2 constructors");
    expect(humanSummary(buildReport({ ...input, calledWithNew: ["Linter"] }), "out")).toContain("Called with new: 1 constructor\n");
  });

  it("omits the field, the sentence and the line when nothing was constructed, and parses old reports", () => {
    for (const report of [buildReport(input), buildReport({ ...input, calledWithNew: [] })]) {
      expect("callStyles" in report).toBe(false);
      expect(toMarkdown(report)).not.toContain("called with new");
      expect(humanSummary(report, "out")).not.toContain("Called with new");
      expect(fromJson(toJson(report)).callStyles).toBeUndefined();
    }
  });
});
