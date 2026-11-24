import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { sandbox, buildInstallArgs, DEFAULT_LIMITS, type ModuleTarget } from "../../src/sandbox/sandbox.js";
import { encode } from "../../src/wire/codec.js";

function fixture(name: string, source: string): ModuleTarget {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "reanimator-sbx-"));
  const entryPath = path.join(dir, name);
  fs.writeFileSync(entryPath, source);
  return { kind: name.endsWith(".mjs") ? "esm" : "cjs", entryPath };
}

const limits = { perCallTimeoutMs: 300, overallTimeoutMs: 10_000 };
const args = (...xs: unknown[]) => xs.map((x) => [encode(x)]);

describe("Sandbox (real child processes)", () => {
  it("has the documented defaults and always ignores scripts", () => {
    expect(DEFAULT_LIMITS).toEqual({ overallTimeoutMs: 30_000, perCallTimeoutMs: 5_000, outputCapBytes: 1_048_576 });
    expect(buildInstallArgs("a", "1.0.0")).toEqual(["install", "--ignore-scripts", "--omit=dev", "--no-audit", "--no-fund", "a@1.0.0"]);
  });

  it("runs package code in a child process with a different pid (Req 7.4)", async () => {
    const target = fixture("m.cjs", "exports.f = () => process.pid;");
    const r = await sandbox.runCalls(target, "f", args(0), limits);
    const outcome = r.outcomes[0];
    expect(outcome.kind).toBe("return");
    if (outcome.kind === "return") {
      expect(typeof outcome.value).toBe("number");
      expect(outcome.value).not.toBe(process.pid);
    }
  });

  it("handles return, throw, hang, never-resolving promise and exit, then continues", async () => {
    const target = fixture(
      "m.cjs",
      `exports.f = (x) => {
        if (x === 1) throw new TypeError('bad');
        if (x === 2) for (;;) {}
        if (x === 3) return new Promise(() => {});
        if (x === 4) process.exit(7);
        console.log('hi');
        return Promise.resolve(x);
      };`,
    );
    const r = await sandbox.runCalls(target, "f", args(0, 1, 2, 3, 4, 5), limits);
    expect(r.outcomes.map((o) => o.kind)).toEqual(["return", "throw", "timeout", "timeout", "crash", "return"]);
    expect(r.outcomes[4]).toMatchObject({ exitCode: 7 });
    expect(r.terminatedBy).toBe("completed");
    expect(r.stdout).toContain("hi");
  });

  it("records remaining cases as overall timeouts", async () => {
    const target = fixture("m.cjs", "exports.f = () => new Promise(() => {});");
    const r = await sandbox.runCalls(target, "f", args(1, 2, 3), { perCallTimeoutMs: 5_000, overallTimeoutMs: 300 });
    expect(r.terminatedBy).toBe("overall-timeout");
    expect(r.outcomes).toHaveLength(3);
    expect(r.outcomes.every((o) => o.kind === "timeout" && o.reason === "overall")).toBe(true);
  });

  it("reports load errors and supports ESM and listExports", async () => {
    const bad = fixture("m.cjs", "throw new Error('nope');");
    const r = await sandbox.runCalls(bad, "f", args(1, 2), limits);
    expect(r.outcomes).toEqual([{ kind: "load-error", message: "nope" }, { kind: "load-error", message: "nope" }]);

    const esm = fixture("m.mjs", "export const f = (x) => x + 1; export const v = 1; export default f;");
    const ok = await sandbox.runCalls(esm, "f", args(1), limits);
    expect(ok.outcomes).toEqual([{ kind: "return", value: 2 }]);
    const listing = await sandbox.listExports(esm, limits);
    expect(listing).toMatchObject({ functionNames: expect.arrayContaining(["f", "default"]), hasDefault: true, defaultIsFunction: true });
  });
});
