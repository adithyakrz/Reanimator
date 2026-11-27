import { describe, expect, it } from "vitest";
import { DEFAULT_PORT, MAIN_USAGE, SERVE_USAGE, parseCliArgs } from "../../src/cli/args.js";
import { runCli } from "../../src/cli/cli.js";
import type { ServerOptions } from "../../src/server/server.js";
import { captureIo, fakeCliDeps } from "../doubles/fake-cli-deps.js";

describe("serve args", () => {
  it("defaults the port", () => {
    expect(parseCliArgs(["serve"])).toEqual({ ok: true, value: { command: "serve", port: DEFAULT_PORT } });
  });

  it.each([["0", 0], ["8080", 8080], ["65535", 65535]])("accepts --port %s", (raw, port) => {
    expect(parseCliArgs(["serve", "--port", raw!])).toEqual({ ok: true, value: { command: "serve", port } });
  });

  it.each(["-1", "65536", "abc", "1.5", ""])("rejects --port %j with serve usage", (raw) => {
    const r = parseCliArgs(["serve", "--port", raw]);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.usage).toBe(SERVE_USAGE);
  });

  it("rejects extra arguments and foreign options", () => {
    expect(parseCliArgs(["serve", "extra"]).ok).toBe(false);
    expect(parseCliArgs(["serve", "--json"]).ok).toBe(false);
    expect(parseCliArgs(["scan", "package.json", "--port", "1"]).ok).toBe(false);
  });

  it("lists serve in the main usage and prints serve help", () => {
    expect(MAIN_USAGE).toContain("reanimator serve [--port <n>]");
    expect(parseCliArgs(["serve", "--help"])).toEqual({ ok: true, value: { command: "help", topic: "serve" } });
  });
});

describe("serve handler", () => {
  it("starts the server with the injected scanner and pipeline and exits 0", async () => {
    const deps = fakeCliDeps();
    const seen: ServerOptions[] = [];
    deps.startServer = async (options) => {
      seen.push(options);
      return { port: 4321, close: async () => {} };
    };
    const { out, io } = captureIo();
    expect(await runCli(["serve", "--port", "0"], deps, io)).toBe(0);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.port).toBe(0);
    expect(seen[0]?.scanner).toBe(deps.scanner);
    expect(seen[0]?.resurrect).toBe(deps.runResurrection);
    expect(out.join("")).toContain("http://127.0.0.1:4321");
  });

  it("exits 3 when the server fails to start", async () => {
    const deps = fakeCliDeps();
    deps.startServer = () => Promise.reject(new Error("EADDRINUSE"));
    const { err, io } = captureIo();
    expect(await runCli(["serve"], deps, io)).toBe(3);
    expect(err.join("")).toContain("EADDRINUSE");
  });

  it("exits 2 with usage for an invalid port and 0 for --help", async () => {
    const bad = captureIo();
    expect(await runCli(["serve", "--port", "70000"], fakeCliDeps(), bad.io)).toBe(2);
    expect(bad.err.join("")).toContain(SERVE_USAGE);
    const help = captureIo();
    expect(await runCli(["serve", "--help"], fakeCliDeps(), help.io)).toBe(0);
    expect(help.out.join("")).toContain(SERVE_USAGE);
  });
});
