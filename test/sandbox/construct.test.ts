import { afterAll, describe, expect, it } from "vitest";
import { fork } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { sandbox, type CallStyle, type ModuleTarget } from "../../src/sandbox/sandbox.js";
import { generateEsmWrapper } from "../../src/patcher/esm-wrapper.js";
import { encode } from "../../src/wire/codec.js";

const RUNNER = path.resolve(__dirname, "../../src/sandbox/runner.cjs");
const { classifyCallStyle } = createRequire(__filename)(RUNNER) as {
  classifyCallStyle: (fn: unknown) => CallStyle;
};

describe("classifyCallStyle", () => {
  it("treats classes as construct", () => {
    expect(classifyCallStyle(class Klass {})).toBe("construct");
    expect(classifyCallStyle(class lower {})).toBe("construct");
  });
  it("treats functions with prototype methods as construct, whatever the case of their name", () => {
    function thing() {}
    thing.prototype.go = () => 0;
    expect(classifyCallStyle(thing)).toBe("construct");
  });
  it("treats capitalised plain functions as construct (uppercase-name rule, may include factories)", () => {
    function Make(x: unknown) {
      return { x };
    }
    expect(classifyCallStyle(Make)).toBe("construct");
  });
  it("keeps lowercase plain, arrow, async, generator and bound functions as call", () => {
    function plain() {}
    const Arrow = () => 0;
    async function Async() {}
    function* Gen() {}
    function Bound() {}
    for (const fn of [plain, Arrow, Async, Gen, Bound.bind(null)]) expect(classifyCallStyle(fn)).toBe("call");
  });
  it("treats non-functions as call and survives a throwing name getter", () => {
    expect(classifyCallStyle(42)).toBe("call");
    expect(classifyCallStyle(undefined)).toBe("call");
    function Hostile() {}
    Object.defineProperty(Hostile, "name", {
      get() {
        throw new Error("no");
      },
    });
    expect(classifyCallStyle(Hostile)).toBe("call");
  });
});

const CJS_SOURCE = `"use strict";
function Ctor(a) { this.a = a; }
class Klass { constructor(x) { this.x = x; } }
function Make(x) { return { x }; }
function plain(x) { return x + 1; }
function Timed(x) {
  this.x = x;
  setInterval(() => {}, 60000);
  setTimeout(() => {}, 60000);
  setImmediate(() => { throw new Error("late " + x); });
}
function Rejects(x) { this.x = x; Promise.reject(new RangeError("rejected " + x)); }
module.exports = { Ctor, Klass, Make, plain, Timed, Rejects };
`;
const NAMES = ["Ctor", "Klass", "Make", "plain", "Timed", "Rejects"];

const tempDirs: string[] = [];
afterAll(() => tempDirs.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));
function dualFixture(): { cjs: ModuleTarget; esm: ModuleTarget } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "reanimator-construct-"));
  tempDirs.push(dir);
  fs.writeFileSync(path.join(dir, "index.cjs"), CJS_SOURCE);
  fs.writeFileSync(path.join(dir, "index.mjs"), generateEsmWrapper(NAMES, "./index.cjs"));
  return {
    cjs: { kind: "cjs", entryPath: path.join(dir, "index.cjs") },
    esm: { kind: "esm", entryPath: path.join(dir, "index.mjs") },
  };
}

const limits = { perCallTimeoutMs: 5_000, overallTimeoutMs: 20_000 };
const inputs = [[encode(1)], [encode("two")]];

describe("Calling constructors with new (real runner)", () => {
  const { cjs, esm } = dualFixture();
  const runBoth = async (fn: string, style: CallStyle) => {
    const viaCjs = await sandbox.runCalls(cjs, fn, inputs, limits, style);
    const viaEsm = await sandbox.runCalls(esm, fn, inputs, limits, style);
    return { cjs: viaCjs.outcomes, esm: viaEsm.outcomes };
  };

  it("lists the call style of each exported function from the original", async () => {
    const listing = await sandbox.listExports(cjs, limits);
    expect(listing.callStyles).toEqual({
      Ctor: "construct",
      Klass: "construct",
      Make: "construct",
      plain: "call",
      Timed: "construct",
      Rejects: "construct",
    });
  });

  it("gives identical instance outcomes for a function constructor through cjs and esm", async () => {
    const r = await runBoth("Ctor", "construct");
    expect(r.cjs).toEqual([
      { kind: "return", value: { $t: "instance", ctor: "Ctor", v: { a: 1 } } },
      { kind: "return", value: { $t: "instance", ctor: "Ctor", v: { a: "two" } } },
    ]);
    expect(r.esm).toEqual(r.cjs);
  });

  it("constructs a class instead of throwing that it cannot be invoked without new", async () => {
    const r = await runBoth("Klass", "construct");
    expect(r.cjs[0]).toEqual({ kind: "return", value: { $t: "instance", ctor: "Klass", v: { x: 1 } } });
    expect(r.esm).toEqual(r.cjs);
    const asCall = await sandbox.runCalls(cjs, "Klass", inputs, limits, "call");
    expect(asCall.outcomes[0]).toMatchObject({ kind: "throw", name: "TypeError" });
  });

  it("encodes the object a capitalised factory returns as an instance of Object on both sides", async () => {
    const r = await runBoth("Make", "construct");
    expect(r.cjs[0]).toEqual({ kind: "return", value: { $t: "instance", ctor: "Object", v: { x: 1 } } });
    expect(r.esm).toEqual(r.cjs);
  });

  it("keeps calling a lowercase plain function", async () => {
    const r = await runBoth("plain", "call");
    expect(r.cjs).toEqual([
      { kind: "return", value: 2 },
      { kind: "return", value: "two1" },
    ]);
    expect(r.esm).toEqual(r.cjs);
  });

  it("attributes a late uncaught error and an unhandled rejection to the call that caused them", async () => {
    const timed = await runBoth("Timed", "construct");
    expect(timed.cjs).toEqual([
      { kind: "throw", name: "Error", message: "late 1" },
      { kind: "throw", name: "Error", message: "late two" },
    ]);
    expect(timed.esm).toEqual(timed.cjs);
    const rejects = await runBoth("Rejects", "construct");
    expect(rejects.cjs).toEqual([
      { kind: "throw", name: "RangeError", message: "rejected 1" },
      { kind: "throw", name: "RangeError", message: "rejected two" },
    ]);
  });

  it("exits on its own after the batch even though the constructor left timers open", async () => {
    const started = Date.now();
    const child = fork(RUNNER, [], { silent: true, cwd: path.dirname(cjs.entryPath) });
    const messages: Array<{ type: string }> = [];
    child.on("message", (m) => messages.push(m as { type: string }));
    const exit = new Promise<{ code: number | null; signal: string | null }>((resolve) =>
      child.once("exit", (code, signal) => resolve({ code, signal })),
    );
    child.send({ mode: "calls", target: cjs, fn: "Timed", inputs, startIndex: 0, callStyle: "construct" });
    const guard = setTimeout(() => child.kill("SIGKILL"), 15_000);
    const result = await exit;
    clearTimeout(guard);
    expect(result).toEqual({ code: 0, signal: null });
    expect(messages.map((m) => m.type)).toEqual(["start", "done", "start", "done", "finished"]);
    expect(Date.now() - started).toBeLessThan(15_000);
  });
});
