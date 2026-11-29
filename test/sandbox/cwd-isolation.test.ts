import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { sandbox, type ModuleTarget } from "../../src/sandbox/sandbox.js";
import { decode, encode } from "../../src/wire/codec.js";

function fixture(source: string): ModuleTarget {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "reanimator-cwd-fixture-"));
  const entryPath = path.join(dir, "m.cjs");
  fs.writeFileSync(entryPath, source);
  return { kind: "cjs", entryPath };
}

const writer = `
  const fs = require('node:fs');
  exports.f = (name) => {
    fs.mkdirSync(name + '/nested', { recursive: true });
    fs.writeFileSync(name + '/file.txt', 'x');
    return process.cwd();
  };
`;

const listRoot = () => fs.readdirSync(process.cwd()).sort();

describe("Sandbox child working directory", () => {
  it("keeps relative writes out of the project and removes the temp dir afterwards", async () => {
    const before = listRoot();
    const name = `zz-junk-${process.pid}`;
    const result = await sandbox.runCalls(fixture(writer), "f", [[encode(name)]], { perCallTimeoutMs: 5_000 });
    const outcome = result.outcomes[0];
    expect(outcome.kind).toBe("return");
    if (outcome.kind !== "return") return;
    const childCwd = decode(outcome.value) as string;
    expect(path.resolve(childCwd)).not.toBe(path.resolve(process.cwd()));
    expect(fs.existsSync(childCwd)).toBe(false);
    expect(listRoot()).toEqual(before);
  });

  it("removes the temp dir even when the child is killed by a timeout", async () => {
    const target = fixture("exports.f = () => { process.stdout.write(process.cwd()); for (;;) {} };");
    const result = await sandbox.runCalls(target, "f", [[encode(1)]], { perCallTimeoutMs: 300, overallTimeoutMs: 5_000 });
    expect(result.outcomes[0].kind).toBe("timeout");
    expect(result.stdout).toContain("reanimator-run-");
    expect(fs.existsSync(result.stdout)).toBe(false);
  });
});
