import { describe, expect, it } from "vitest";
import { compareOutcomes, selectSeed } from "../../src/prover/compare.js";
import type { CallOutcome } from "../../src/sandbox/sandbox.js";
import type { Wire } from "../../src/wire/codec.js";

const ret = (value: Wire): CallOutcome => ({ kind: "return", value });
const thr = (name: string, message: string): CallOutcome => ({ kind: "throw", name, message });
const crash: CallOutcome = { kind: "crash", exitCode: 1, signal: null };
const loadErr = (message: string): CallOutcome => ({ kind: "load-error", message });
const timeout = (reason: "per-call" | "overall"): CallOutcome => ({ kind: "timeout", reason });

describe("compareOutcomes", () => {
  it("compares returns by decoded deep equality", () => {
    expect(compareOutcomes(ret([1, { a: 2 }]), ret([1, { a: 2 }]))).toEqual({ equal: true });
    expect(compareOutcomes(ret(1), ret(2))).toEqual({ equal: false, mismatchKind: "value" });
    expect(compareOutcomes(ret({ $t: "nan" }), ret({ $t: "nan" })).equal).toBe(true);
    expect(compareOutcomes(ret({ $t: "negzero" }), ret(0)).equal).toBe(false);
  });

  it("compares throws by name and message only", () => {
    expect(compareOutcomes(thr("TypeError", "x"), thr("TypeError", "x")).equal).toBe(true);
    expect(compareOutcomes(thr("TypeError", "x"), thr("RangeError", "x"))).toEqual({ equal: false, mismatchKind: "error" });
    expect(compareOutcomes(thr("TypeError", "x"), thr("TypeError", "y"))).toEqual({ equal: false, mismatchKind: "error" });
  });

  it("treats crash/crash and load-error/load-error as equal", () => {
    expect(compareOutcomes(crash, { kind: "crash", exitCode: null, signal: "SIGKILL" }).equal).toBe(true);
    expect(compareOutcomes(loadErr("a"), loadErr("b")).equal).toBe(true);
  });

  it("treats timeouts as equal only for the same reason", () => {
    expect(compareOutcomes(timeout("per-call"), timeout("per-call")).equal).toBe(true);
    expect(compareOutcomes(timeout("per-call"), timeout("overall")).equal).toBe(false);
  });

  it("reports a kind mismatch for different kinds, symmetrically", () => {
    const all = [ret(1), thr("E", "m"), crash, loadErr("x"), timeout("per-call")];
    for (const a of all) {
      for (const b of all) {
        if (a.kind === b.kind) continue;
        expect(compareOutcomes(a, b)).toEqual({ equal: false, mismatchKind: "kind" });
      }
    }
  });
});

describe("selectSeed", () => {
  it("uses the user seed when supplied, even if 0", () => {
    expect(selectSeed(0, () => 0.5)).toEqual({ seed: 0, source: "user" });
    expect(selectSeed(42, () => 0.5)).toEqual({ seed: 42, source: "user" });
  });

  it("generates an integer seed from the random source otherwise", () => {
    expect(selectSeed(undefined, () => 0.5)).toEqual({ seed: 2 ** 31, source: "generated" });
    const { seed } = selectSeed(undefined, () => 0.999999999);
    expect(Number.isInteger(seed)).toBe(true);
    expect(seed).toBeLessThan(2 ** 32);
  });
});
