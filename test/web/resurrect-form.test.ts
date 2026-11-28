import { describe, expect, it } from "vitest";
import { isNpmPackageSpec, validateResurrectForm } from "../../src/web/view-models.js";

const form = (packageSpec: string, seed = "", runs = "") => validateResurrectForm({ packageSpec, seed, runs });

describe("isNpmPackageSpec", () => {
  it("accepts names, scoped names, and versions", () => {
    for (const spec of ["left-pad", "left-pad@1.3.0", "@scope/pkg", "@scope/pkg@^2.0.0"]) {
      expect(isNpmPackageSpec(spec)).toBe(true);
    }
  });

  it("rejects non-npm sources and uppercase names", () => {
    for (const spec of ["", "github:a/b", "git+https://x/y.git", "file:../x", "./local", "https://x.com/a.tgz", "Left-Pad", "pkg@"]) {
      expect(isNpmPackageSpec(spec)).toBe(false);
    }
  });
});

describe("validateResurrectForm", () => {
  it("builds a request with only the entered fields", () => {
    expect(form("  left-pad@1.3.0 ")).toEqual({ ok: true, request: { package: "left-pad@1.3.0" } });
    expect(form("left-pad", "-7", "50")).toEqual({ ok: true, request: { package: "left-pad", seed: -7, runs: 50 } });
  });

  it("trims seed and runs, and omits whitespace-only fields", () => {
    expect(form("left-pad", " 42", " 5 ")).toEqual({ ok: true, request: { package: "left-pad", seed: 42, runs: 5 } });
    expect(form("left-pad", "   ", "\t")).toEqual({ ok: true, request: { package: "left-pad" } });
  });

  it("reports a blank spec and a non-npm spec with the design messages", () => {
    expect(form("   ")).toEqual({
      ok: false,
      errors: { packageSpec: "Enter a package name, for example left-pad or left-pad@1.3.0." },
    });
    const result = form("github:user/repo");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.packageSpec).toMatch(/Only npm packages .* are supported in this version\./);
  });

  it("rejects seeds and runs that are not safe integers in range", () => {
    for (const seed of ["1.5", "abc", "9007199254740992", "1e3"]) {
      const result = form("left-pad", seed);
      expect(result.ok === false && result.errors.seed !== undefined).toBe(true);
    }
    for (const runs of ["0", "-1", "2.5", "9007199254740992"]) {
      const result = form("left-pad", "", runs);
      expect(result.ok === false && result.errors.runs !== undefined).toBe(true);
    }
  });
});
