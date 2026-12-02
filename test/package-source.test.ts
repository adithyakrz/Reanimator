import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createPackageSource,
  INSTALL_TIMEOUT_MS,
  NpmPackageNotFoundError,
  packageDirFor,
} from "../src/package/package-source.js";
import { buildInstallArgs, type NpmResult, type Sandbox, type SandboxLimits } from "../src/sandbox/sandbox.js";

function fakeSandbox(result: NpmResult, onRun?: (args: string[], cwd: string) => Promise<void>) {
  const calls: { args: string[]; cwd: string; limits?: Partial<SandboxLimits> }[] = [];
  const sandbox: Sandbox = {
    async runCalls() {
      throw new Error("not used");
    },
    async listExports() {
      throw new Error("not used");
    },
    async runNpm(args, cwd, limits) {
      calls.push({ args, cwd, limits });
      await onRun?.(args, cwd);
      return result;
    },
  };
  return { sandbox, calls };
}

describe("PackageSource", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "pkgsrc-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("buildInstallArgs includes --ignore-scripts", () => {
    expect(buildInstallArgs("left-pad", "1.0.0")).toContain("--ignore-scripts");
    expect(buildInstallArgs("@scope/x", "latest")).toContain("--ignore-scripts");
  });

  it("acquire passes --ignore-scripts to Sandbox.runNpm", async () => {
    const { sandbox, calls } = fakeSandbox(
      { exitCode: 0, stdout: "", stderr: "", terminatedBy: "completed" },
      async (_args, cwd) => {
        const pkgDir = packageDirFor(cwd, "left-pad");
        await mkdir(pkgDir, { recursive: true });
        await writeFile(path.join(pkgDir, "package.json"), JSON.stringify({ name: "left-pad", version: "1.3.0" }));
      },
    );
    const acquired = await createPackageSource(sandbox).acquire({ name: "left-pad", version: "1.3.0" }, dir);
    expect(calls).toHaveLength(1);
    expect(calls[0].args).toContain("--ignore-scripts");
    expect(calls[0].args).toContain("left-pad@1.3.0");
    expect(acquired.version).toBe("1.3.0");
  });

  it("writes a staging package.json and installs with cwd set to the target dir and --prefix pointing at it", async () => {
    const target = path.join(dir, "original");
    let manifestAtInstall: unknown;
    const { sandbox, calls } = fakeSandbox(
      { exitCode: 0, stdout: "", stderr: "", terminatedBy: "completed" },
      async (_args, cwd) => {
        manifestAtInstall = JSON.parse(await readFile(path.join(cwd, "package.json"), "utf8"));
        const pkgDir = packageDirFor(cwd, "left-pad");
        await mkdir(pkgDir, { recursive: true });
        await writeFile(path.join(pkgDir, "package.json"), JSON.stringify({ name: "left-pad", version: "1.3.0" }));
      },
    );
    await createPackageSource(sandbox).acquire({ name: "left-pad", version: "1.3.0" }, target);
    expect(manifestAtInstall).toMatchObject({ private: true });
    expect(calls[0].cwd).toBe(target);
    const { args } = calls[0];
    expect(args[args.indexOf("--prefix") + 1]).toBe(".");
    expect(args).toContain("--ignore-scripts");
  });
  it("keeps an existing package.json in the target dir", async () => {
    await writeFile(path.join(dir, "package.json"), JSON.stringify({ name: "mine" }));
    const { sandbox } = fakeSandbox({ exitCode: 1, stdout: "", stderr: "x", terminatedBy: "completed" });
    await createPackageSource(sandbox).acquire({ name: "x" }, dir).catch(() => undefined);
    expect(JSON.parse(await readFile(path.join(dir, "package.json"), "utf8"))).toEqual({ name: "mine" });
  });
  it("maps E404 npm failure to NpmPackageNotFoundError", async () => {
    const { sandbox } = fakeSandbox({
      exitCode: 1,
      stdout: "",
      stderr: "npm error code E404\nnpm error 404 Not Found - GET https://registry.npmjs.org/nope",
      terminatedBy: "completed",
    });
    await expect(createPackageSource(sandbox).acquire({ name: "nope" }, dir)).rejects.toBeInstanceOf(
      NpmPackageNotFoundError,
    );
  });

  it("other npm failures are not reported as not-found", async () => {
    const { sandbox } = fakeSandbox({ exitCode: 1, stdout: "", stderr: "ECONNRESET", terminatedBy: "completed" });
    const err = await createPackageSource(sandbox).acquire({ name: "x" }, dir).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(NpmPackageNotFoundError);
  });

  it("gives npm install 120 s by default instead of the 30 s Sandbox batch limit", async () => {
    const { sandbox, calls } = fakeSandbox({ exitCode: 1, stdout: "", stderr: "x", terminatedBy: "completed" });
    await createPackageSource(sandbox).acquire({ name: "x" }, dir).catch(() => undefined);
    expect(INSTALL_TIMEOUT_MS).toBe(120_000);
    expect(calls[0].limits).toEqual({ overallTimeoutMs: 120_000 });
  });

  it("uses a configured install timeout and names it when npm runs out of time", async () => {
    const { sandbox, calls } = fakeSandbox({ exitCode: null, stdout: "", stderr: "", terminatedBy: "overall-timeout" });
    const err = await createPackageSource(sandbox, { installTimeoutMs: 45_000 })
      .acquire({ name: "slow", version: "1.0.0" }, dir)
      .catch((e: unknown) => e);
    expect(calls[0].limits).toEqual({ overallTimeoutMs: 45_000 });
    expect((err as Error).message).toBe("npm install timed out after 45 s for slow@1.0.0");
  });
});
