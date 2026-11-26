import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { parseCliArgs } from "../../src/cli/args.js";
import { exitCodeForScan, exitCodeForVerdict } from "../../src/cli/exit-codes.js";

describe("parseCliArgs", () => {
  it("parses resurrect with all options", () => {
    const r = parseCliArgs(["resurrect", "left-pad@1.3.0", "--seed", "7", "--runs=50", "--out", "o", "--json"]);
    expect(r).toEqual({ ok: true, value: { command: "resurrect", packageSpec: "left-pad@1.3.0", seed: 7, runs: 50, out: "o", json: true } });
  });

  it("parses scan with threshold", () => {
    const r = parseCliArgs(["scan", "package.json", "--threshold", "365"]);
    expect(r).toEqual({ ok: true, value: { command: "scan", manifest: "package.json", threshold: 365, json: false } });
  });

  it("accepts a negative seed with = syntax", () => {
    const r = parseCliArgs(["resurrect", "foo", "--seed=-5"]);
    expect(r.ok && r.value.command === "resurrect" && r.value.seed).toBe(-5);
  });

  it("returns help for --help and per-command help", () => {
    expect(parseCliArgs(["--help"])).toEqual({ ok: true, value: { command: "help", topic: "main" } });
    expect(parseCliArgs(["scan", "--help"])).toEqual({ ok: true, value: { command: "help", topic: "scan" } });
    expect(parseCliArgs(["resurrect", "--help"])).toEqual({ ok: true, value: { command: "help", topic: "resurrect" } });
  });

  it.each([
    [[]],
    [["bogus"]],
    [["resurrect"]],
    [["scan"]],
    [["scan", "a", "b"]],
    [["resurrect", "foo", "--bogus"]],
    [["resurrect", "foo", "--runs", "0"]],
    [["resurrect", "foo", "--runs", "1.5"]],
    [["resurrect", "foo", "--seed", "abc"]],
    [["scan", "package.json", "--threshold", "0"]],
    [["scan", "package.json", "--seed", "1"]],
    [["resurrect", "foo", "--threshold", "5"]],
  ])("rejects %j as a usage error", (argv) => {
    const r = parseCliArgs(argv);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.usage).toContain("Usage");
  });

  it.each(["git:foo/bar", "github:foo/bar", "file:../x", "http://x.io/a.tgz", "https://x.io/a.tgz", "git+https://x.io/r.git"])(
    "rejects non-npm source %s saying only npm is supported",
    (src) => {
      const r = parseCliArgs(["resurrect", src]);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.message).toContain("only npm is supported");
    },
  );

  it("property: positive integer --runs round-trips, non-positive is rejected", () => {
    fc.assert(
      fc.property(fc.integer({ min: -1000, max: 1000 }), (n) => {
        const r = parseCliArgs(["resurrect", "foo", `--runs=${n}`]);
        expect(r.ok).toBe(n > 0);
      }),
    );
  });
});

describe("exit codes", () => {
  it("maps scan results", () => {
    expect(exitCodeForScan({ flaggedCount: 0 })).toBe(0);
    expect(exitCodeForScan({ flaggedCount: 2 })).toBe(1);
  });
  it("maps verdicts", () => {
    expect(exitCodeForVerdict("pass")).toBe(0);
    expect(exitCodeForVerdict("fail")).toBe(1);
    expect(exitCodeForVerdict("inconclusive")).toBe(1);
  });
});
