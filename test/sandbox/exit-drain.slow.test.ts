import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { sandbox, type ModuleTarget } from "../../src/sandbox/sandbox.js";

// Real child processes with a host event loop that is blocked for 300 ms at a time, like a host under heavy CPU load.
// Before the fix the host recorded unsent cases as crashes with exit code 0 in every batch.
describe("a busy host still receives every result the child sent", () => {
  it("records only the thrown errors, never a crash", { timeout: 115_000 }, async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "reanimator-drain-"));
    const entryPath = path.join(dir, "m.cjs");
    fs.writeFileSync(entryPath, "exports.f = () => { throw new Error('options.uri is a required argument'); };");
    const target: ModuleTarget = { kind: "cjs", entryPath };
    const inputs = Array.from({ length: 20 }, () => []);
    const blocker = setInterval(() => {
      const until = Date.now() + 300;
      while (Date.now() < until);
    }, 150);
    try {
      const r = await sandbox.runCalls(target, "f", inputs, { overallTimeoutMs: 90_000, perCallTimeoutMs: 60_000 });
      expect(r.outcomes.map((o) => o.kind)).toEqual(inputs.map(() => "throw"));
    } finally {
      clearInterval(blocker);
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
