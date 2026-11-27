import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runCli, type CliDeps } from "../../src/cli/cli.js";
import { scan } from "../../src/scanner/scanner.js";
import type { RegistryResult } from "../../src/scanner/registry.js";
import { captureIo, fakeCliDeps } from "../doubles/fake-cli-deps.js";
import { createFakeRegistryClient } from "../doubles/fake-registry-client.js";

const NOW = new Date("2024-06-07T00:00:00.000Z");

function packument(name: string, deprecated?: string): RegistryResult {
  return {
    ok: true,
    data: {
      name,
      versions: { "1.0.0": deprecated === undefined ? {} : { deprecated } },
      time: { created: "2024-01-01T00:00:00.000Z", "1.0.0": "2024-05-01T00:00:00.000Z" },
    },
  };
}

function depsWith(results: Record<string, RegistryResult>): CliDeps {
  const registry = createFakeRegistryClient(results);
  return {
    ...fakeCliDeps(),
    scanner: { scan: (source, options) => scan(source, { ...options, registry, now: NOW }) },
  };
}

let tmp: string;

beforeEach(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), "reanimator-scan-"));
});

afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

async function writeManifest(dependencies: Record<string, string>): Promise<string> {
  const file = path.join(tmp, "package.json");
  await writeFile(file, JSON.stringify({ name: "app", dependencies }));
  return file;
}

describe("CLI scan path", () => {
  it("exits 0 when no dependency is flagged", async () => {
    const manifest = await writeManifest({ fresh: "1.0.0" });
    const { out, io } = captureIo();
    const code = await runCli(["scan", manifest], depsWith({ fresh: packument("fresh") }), io);
    expect(code).toBe(0);
    expect(out.join("")).toContain("Flagged: 0");
  });

  it("exits 1 when one dependency is deprecated", async () => {
    const manifest = await writeManifest({ fresh: "1.0.0", old: "1.0.0" });
    const { out, io } = captureIo();
    const code = await runCli(
      ["scan", manifest],
      depsWith({ fresh: packument("fresh"), old: packument("old", "use something else") }),
      io,
    );
    expect(code).toBe(1);
    expect(out.join("")).toContain("Flagged: 1");
    expect(out.join("")).toContain("old@1.0.0: deprecated");
  });

  it("exits 3 for a missing manifest and names the path on stderr", async () => {
    const missing = path.join(tmp, "nowhere", "package.json");
    const { out, err, io } = captureIo();
    const code = await runCli(["scan", missing], depsWith({}), io);
    expect(code).toBe(3);
    expect(out).toEqual([]);
    expect(err.join("")).toContain(missing);
  });
});
