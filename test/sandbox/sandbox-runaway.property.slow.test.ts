import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { sandbox, type ModuleTarget } from "../../src/sandbox/sandbox.js";
import { encode } from "../../src/wire/codec.js";

const target: ModuleTarget = { kind: "cjs", entryPath: path.resolve(__dirname, "../fixtures/runaway.cjs") };
const limits = { perCallTimeoutMs: 100, overallTimeoutMs: 20_000 };

type Call = { mode: 0 | 1 | 2 | 3; n: number };
const callArb: fc.Arbitrary<Call> = fc.record({
  mode: fc.constantFrom<0 | 1 | 2 | 3>(0, 1, 2, 3),
  n: fc.integer({ min: 1, max: 100 }),
});

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function allGone(pids: number[]): Promise<boolean> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    if (!pids.some(alive)) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return !pids.some(alive);
}

describe("Sandbox runaway calls (real child processes)", () => {
  // Feature: reanimator, Property 26: Sandbox terminates runaway calls and the host continues
  // Validates: Requirements 7.2, 7.3, 7.6
  // numRuns stays at the minimum of 100. Each run forks real children and waits up to 100 ms per runaway call.
  it("terminates runaway calls, keeps order and normal results, and the host continues", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "reanimator-runaway-"));
    const logPath = path.join(dir, "pids.log");
    await fc.assert(
      fc.asyncProperty(fc.array(callArb, { minLength: 1, maxLength: 6 }), async (calls) => {
        fs.writeFileSync(logPath, "");
        const inputs = calls.map((c) => [encode(c.mode), encode(c.n), encode(logPath)]);
        const result = await sandbox.runCalls(target, "f", inputs, limits);

        expect(result.outcomes).toHaveLength(calls.length);
        expect(result.terminatedBy).toBe("completed");
        calls.forEach((c, i) => {
          const o = result.outcomes[i];
          if (c.mode === 0) {
            expect(o.kind).toBe("return");
            if (o.kind === "return") expect((o.value as number[])[0]).toBe(c.n * 2);
          } else if (c.mode === 3) {
            expect(o).toMatchObject({ kind: "crash", exitCode: c.n });
          } else {
            expect(o).toEqual({ kind: "timeout", reason: "per-call" });
          }
        });

        const pids = [...new Set(fs.readFileSync(logPath, "utf8").split("\n").filter(Boolean).map(Number))];
        expect(pids).not.toContain(process.pid);
        expect(await allGone(pids)).toBe(true);
      }),
      { numRuns: 100 },
    );
    expect(process.pid).toBeGreaterThan(0); // host is still running
  });
});
