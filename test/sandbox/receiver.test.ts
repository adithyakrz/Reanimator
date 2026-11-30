import { afterAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { sandbox, type ModuleTarget } from "../../src/sandbox/sandbox.js";
import { generateEsmWrapper } from "../../src/patcher/esm-wrapper.js";
import { encode } from "../../src/wire/codec.js";
const { selectReceiver } = createRequire(__filename)("../../src/sandbox/runner.cjs") as {
  selectReceiver: (mod: unknown, kind: "cjs" | "esm") => unknown;
};
function namespaceLike(entries: Record<string, unknown>): object {
  return Object.freeze(Object.assign(Object.create(null), entries));
}
describe("selectReceiver", () => {
  it("uses module.exports for cjs", () => {
    const exports = { f() {} };
    expect(selectReceiver(exports, "cjs")).toBe(exports);
  });
  it("uses the namespace's object or function default for esm", () => {
    const exportsObject = { f() {} };
    const exportsFunction = () => 0;
    expect(selectReceiver(namespaceLike({ f: exportsObject.f, default: exportsObject }), "esm")).toBe(exportsObject);
    expect(selectReceiver(namespaceLike({ default: exportsFunction }), "esm")).toBe(exportsFunction);
  });
  it("falls back to the namespace when esm has no usable default", () => {
    for (const ns of [namespaceLike({ f() {} }), namespaceLike({ default: null }), namespaceLike({ default: 3 })]) {
      expect(selectReceiver(ns, "esm")).toBe(ns);
    }
  });
});
const CJS_SOURCE = `"use strict";
function Ctor() { this.a = 1; return this.a; }
function helper() { return 41; }
function usesHelper(x) { return this.helper() + x; }
function receiverIsExports() { return this === module.exports; }
module.exports = { Ctor, helper, usesHelper, receiverIsExports };
`;
const tempDirs: string[] = [];
function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "reanimator-receiver-"));
  tempDirs.push(dir);
  return dir;
}
afterAll(() => tempDirs.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));
function dualFixture(): { cjs: ModuleTarget; esm: ModuleTarget } {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, "index.cjs"), CJS_SOURCE);
  fs.writeFileSync(path.join(dir, "index.mjs"), generateEsmWrapper(["Ctor", "helper", "usesHelper", "receiverIsExports"], "./index.cjs"));
  return {
    cjs: { kind: "cjs", entryPath: path.join(dir, "index.cjs") },
    esm: { kind: "esm", entryPath: path.join(dir, "index.mjs") },
  };
}
const limits = { perCallTimeoutMs: 5_000, overallTimeoutMs: 20_000 };
describe("Sandbox call receiver (real runner)", () => {
  const { cjs, esm } = dualFixture();
  it("lets a constructor assign to this through both the CJS entry and its ESM wrapper", async () => {
    const viaCjs = await sandbox.runCalls(cjs, "Ctor", [[]], limits);
    const viaEsm = await sandbox.runCalls(esm, "Ctor", [[]], limits);
    expect(viaCjs.outcomes[0]).toEqual({ kind: "return", value: encode(1) });
    expect(viaEsm.outcomes).toEqual(viaCjs.outcomes);
  });
  it("resolves this.helper() on module.exports through both sides", async () => {
    const viaCjs = await sandbox.runCalls(cjs, "usesHelper", [[encode(1)]], limits);
    const viaEsm = await sandbox.runCalls(esm, "usesHelper", [[encode(1)]], limits);
    expect(viaCjs.outcomes[0]).toEqual({ kind: "return", value: encode(42) });
    expect(viaEsm.outcomes).toEqual(viaCjs.outcomes);
  });
  it("passes module.exports itself as this through both sides", async () => {
    const viaCjs = await sandbox.runCalls(cjs, "receiverIsExports", [[]], limits);
    const viaEsm = await sandbox.runCalls(esm, "receiverIsExports", [[]], limits);
    expect(viaCjs.outcomes[0]).toEqual({ kind: "return", value: encode(true) });
    expect(viaEsm.outcomes).toEqual(viaCjs.outcomes);
  });
  it("uses the namespace as this for a true ESM module without default", async () => {
    const dir = tempDir();
    const entryPath = path.join(dir, "index.mjs");
    fs.writeFileSync(entryPath, "export function helper() { return 2; }\nexport function g(x) { return this.helper() * x; }\n");
    const result = await sandbox.runCalls({ kind: "esm", entryPath }, "g", [[encode(5)]], limits);
    expect(result.outcomes[0]).toEqual({ kind: "return", value: encode(10) });
  });
});
