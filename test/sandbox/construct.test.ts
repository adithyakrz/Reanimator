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
const fs = require("node:fs");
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
function lateRead(x) {
  fs.readFile(__filename, () => {
    process.stdout.write("late fired\\n");
    throw new Error("late " + x);
  });
  return typeof x === "number" && x % 2 === 1 ? new Promise((resolve) => setTimeout(() => resolve(x), 5)) : x;
}
function syncThrow(x) { throw new TypeError("sync " + x); }
function returnsRejection(x) { return Promise.reject(new RangeError("returned " + x)); }
function microtaskThrow(x) { Promise.resolve().then(() => { throw new Error("micro " + x); }); return x; }
function tickThrow(x) { process.nextTick(() => { throw new Error("tick " + x); }); return x; }
function queuedThrow(x) { queueMicrotask(() => { throw new SyntaxError("queued " + x); }); return { x }; }
module.exports = { Ctor, Klass, Make, plain, Timed, Rejects, lateRead, syncThrow, returnsRejection, microtaskThrow, tickThrow, queuedThrow };
`;
const NAMES = [
  "Ctor", "Klass", "Make", "plain", "Timed", "Rejects",
  "lateRead", "syncThrow", "returnsRejection", "microtaskThrow", "tickThrow", "queuedThrow",
];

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
      lateRead: "call",
      syncThrow: "call",
      returnsRejection: "call",
      microtaskThrow: "call",
      tickThrow: "call",
      queuedThrow: "call",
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

  it("ignores an error thrown later from setImmediate and an unhandled rejection the call did not return", async () => {
    const timed = await runBoth("Timed", "construct");
    expect(timed.cjs).toEqual([
      { kind: "return", value: { $t: "instance", ctor: "Timed", v: { x: 1 } } },
      { kind: "return", value: { $t: "instance", ctor: "Timed", v: { x: "two" } } },
    ]);
    expect(timed.esm).toEqual(timed.cjs);
    const rejects = await runBoth("Rejects", "construct");
    expect(rejects.cjs).toEqual([
      { kind: "return", value: { $t: "instance", ctor: "Rejects", v: { x: 1 } } },
      { kind: "return", value: { $t: "instance", ctor: "Rejects", v: { x: "two" } } },
    ]);
    expect(rejects.esm).toEqual(rejects.cjs);
  });

  it("never attributes an I/O callback error to any call and finishes the batch, identically on two runs", async () => {
    const many = Array.from({ length: 20 }, (_, i) => [encode(i)]);
    const first = await sandbox.runCalls(cjs, "lateRead", many, limits, "call");
    const second = await sandbox.runCalls(cjs, "lateRead", many, limits, "call");
    const expected = many.map((_, i) => ({ kind: "return", value: i }));
    expect(first.outcomes).toEqual(expected);
    expect(second.outcomes).toEqual(expected);
    expect(first.terminatedBy).toBe("completed");
    expect(first.stdout).toContain("late fired");
  });

  it("still records a synchronous throw and a rejected promise the call returns", async () => {
    const sync = await runBoth("syncThrow", "call");
    expect(sync.cjs).toEqual([
      { kind: "throw", name: "TypeError", message: "sync 1" },
      { kind: "throw", name: "TypeError", message: "sync two" },
    ]);
    expect(sync.esm).toEqual(sync.cjs);
    const returned = await runBoth("returnsRejection", "call");
    expect(returned.cjs).toEqual([
      { kind: "throw", name: "RangeError", message: "returned 1" },
      { kind: "throw", name: "RangeError", message: "returned two" },
    ]);
    expect(returned.esm).toEqual(returned.cjs);
  });

  it("ignores a rejection from a promise chain the call did not return and a process.nextTick throw", async () => {
    for (const fn of ["microtaskThrow", "tickThrow"]) {
      const r = await runBoth(fn, "call");
      expect(r.cjs).toEqual([
        { kind: "return", value: 1 },
        { kind: "return", value: "two" },
      ]);
      expect(r.esm).toEqual(r.cjs);
    }
  });

  it("attributes a throw from a queueMicrotask callback to the call that queued it", async () => {
    const r = await runBoth("queuedThrow", "call");
    expect(r.cjs).toEqual([
      { kind: "throw", name: "SyntaxError", message: "queued 1" },
      { kind: "throw", name: "SyntaxError", message: "queued two" },
    ]);
    expect(r.esm).toEqual(r.cjs);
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
