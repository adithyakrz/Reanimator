import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  NoTestableExportsError,
  PackageNotFoundError,
  createAnalyzer,
} from "../../src/analyzer/analyzer.js";
import { createSandbox } from "../../src/sandbox/sandbox.js";
import { FixturePackageSource } from "../doubles/fixture-package-source.js";

type Files = Record<string, string>;

let tmp: string;

beforeEach(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), "reanimator-analyzer-"));
});

afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

async function writeFiles(dir: string, files: Files): Promise<void> {
  for (const [rel, text] of Object.entries(files)) {
    const file = path.join(dir, rel);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, text, "utf8");
  }
}

async function analyzeFixture(files: Files) {
  const fixtureDir = path.join(tmp, "fixture");
  await writeFiles(fixtureDir, files);
  const pkg = await new FixturePackageSource(fixtureDir).acquire({ name: "fixture-pkg" }, path.join(tmp, "install"));
  return createAnalyzer().analyze(pkg, path.join(tmp, "out"), createSandbox());
}

const JS = "exports.add = function add(a, b) { return a + b; };\n";
const DTS = "export declare function add(a: number, b: number): number;\n";

describe("Analyzer declaration discovery (Req 3.2)", () => {
  it.each(["types", "typings"])("uses the declaration file referenced by the %s field", async (field) => {
    const spec = await analyzeFixture({
      "package.json": JSON.stringify({ name: "fixture-pkg", version: "1.0.0", main: "index.js", [field]: "lib/api.d.ts" }),
      "index.js": JS,
      "lib/api.d.ts": DTS,
    });
    const add = spec.functions.find((f) => f.name === "add")!;
    expect(add.parameters.map((p) => p.slot)).toEqual([
      { type: { kind: "number" }, provenance: "declared" },
      { type: { kind: "number" }, provenance: "declared" },
    ]);
    expect(add.returnType).toEqual({ type: { kind: "number" }, provenance: "declared" });
  });

  it("falls back to unknown types when no declaration field is present", async () => {
    const spec = await analyzeFixture({
      "package.json": JSON.stringify({ name: "fixture-pkg", version: "1.0.0", main: "index.js" }),
      "index.js": JS,
    });
    const add = spec.functions.find((f) => f.name === "add")!;
    expect(add.parameters.every((p) => p.slot.provenance === "unknown")).toBe(true);
  });
});

describe("Analyzer error conditions", () => {
  it("throws PackageNotFoundError when the package has no package.json (Req 3.6)", async () => {
    const packageDir = path.join(tmp, "empty");
    await mkdir(packageDir, { recursive: true });
    const pkg = { name: "missing-pkg", version: "0.0.0", installRoot: tmp, packageDir };
    await expect(createAnalyzer().analyze(pkg, path.join(tmp, "out"), createSandbox())).rejects.toBeInstanceOf(
      PackageNotFoundError,
    );
  });

  it("throws NoTestableExportsError when the package exports no functions (Req 3.7)", async () => {
    await expect(
      analyzeFixture({
        "package.json": JSON.stringify({ name: "fixture-pkg", version: "1.0.0", main: "index.js" }),
        "index.js": "module.exports = { answer: 42 };\n",
      }),
    ).rejects.toBeInstanceOf(NoTestableExportsError);
  });
});
