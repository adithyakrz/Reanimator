import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { buildInstallArgs, DEFAULT_LIMITS } from "../../src/sandbox/sandbox.js";

const root = path.join(__dirname, "..", "..");
const read = (...p: string[]) => fs.readFileSync(path.join(root, ...p), "utf8");

describe("Sandbox constants and install arguments", () => {
  it("uses 30 s overall, 5 s per call and a 1 MiB output cap by default (Req 7.1, 7.2, 7.3)", () => {
    expect(DEFAULT_LIMITS.overallTimeoutMs).toBe(30_000);
    expect(DEFAULT_LIMITS.perCallTimeoutMs).toBe(5_000);
    expect(DEFAULT_LIMITS.outputCapBytes).toBe(1024 * 1024);
  });

  it("always passes --ignore-scripts when installing (Req 7.5)", () => {
    const args = buildInstallArgs("left-pad", "1.3.0");
    expect(args[0]).toBe("install");
    expect(args).toContain("--ignore-scripts");
    expect(args).toContain("left-pad@1.3.0");
  });
});

describe("Sandbox isolation claims", () => {
  const isolationClaim = /(file\s?system|environment|network)[^.\n]*isolat|isolat\w*[^.\n]*(file\s?system|environment|network)/i;

  it("documents that it is not a security boundary (Req 7.7)", () => {
    expect(read("src", "sandbox", "sandbox.ts")).toMatch(/not a security boundary/i);
  });

  it("makes no filesystem or environment isolation claim in source docs or README (Req 7.7)", () => {
    const source = read("src", "sandbox", "sandbox.ts");
    const header = source.slice(0, source.indexOf("import "));
    // The header may mention these words only to deny sharing; strip the sentence that does so.
    const claims = header.split(/(?<=\.)\s/).filter((s) => isolationClaim.test(s) && !/share|not/i.test(s));
    expect(claims).toEqual([]);
    expect(read("README.md")).not.toMatch(isolationClaim);
  });
});
