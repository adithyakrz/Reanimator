import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  BehaviorSpecParseError,
  parseBehaviorSpec,
  serializeBehaviorSpec,
  writeBehaviorSpec,
  type BehaviorSpec,
} from "../../src/analyzer/behavior-spec.js";

const sample: BehaviorSpec = {
  schemaVersion: 1,
  package: { name: "left-pad", version: "1.0.0" },
  moduleFormat: "commonjs",
  functions: [
    {
      name: "default",
      moduleFormat: "commonjs",
      parameters: [
        { name: "s", slot: { type: { kind: "string" }, provenance: "declared" } },
        { name: "n", slot: { type: { kind: "union", members: [{ kind: "number" }, { kind: "literal", value: "x" }] }, provenance: "inferred" } },
      ],
      returnType: { type: { kind: "unknown" }, provenance: "unknown" },
      observedBehavior: "pads a string",
    },
  ],
};

describe("behavior-spec", () => {
  it("round-trips a spec through serialize and parse", () => {
    expect(parseBehaviorSpec(serializeBehaviorSpec(sample))).toEqual(sample);
  });

  it("rejects malformed input", () => {
    expect(() => parseBehaviorSpec("{")).toThrow(BehaviorSpecParseError);
    expect(() => parseBehaviorSpec(JSON.stringify({ ...sample, functions: [] }))).toThrow(/must not be empty/);
    expect(() => parseBehaviorSpec(JSON.stringify({ ...sample, schemaVersion: 2 }))).toThrow(/schemaVersion/);
    const bad = structuredClone(sample);
    (bad.functions[0].returnType as { provenance: string }).provenance = "guess";
    expect(() => parseBehaviorSpec(JSON.stringify(bad))).toThrow(/provenance/);
  });

  it("writes behavior-spec.json into the output directory", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "bspec-"));
    try {
      const file = await writeBehaviorSpec(sample, path.join(dir, "out"));
      expect(path.basename(file)).toBe("behavior-spec.json");
      expect(parseBehaviorSpec(await readFile(file, "utf8"))).toEqual(sample);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
