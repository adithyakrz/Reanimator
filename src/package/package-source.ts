/**
 * PackageSource: acquires an npm package into a job directory.
 * Installs always run through Sandbox.runNpm with buildInstallArgs, so install scripts never run.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { buildInstallArgs, type Sandbox } from "../sandbox/sandbox.js";

export interface NpmPackageSpec {
  name: string;
  version?: string;
}

export interface AcquiredPackage {
  name: string;
  version: string;
  installRoot: string;
  packageDir: string;
}

export interface PackageSource {
  acquire(spec: NpmPackageSpec, dir: string): Promise<AcquiredPackage>;
}

export class UnsupportedSourceError extends Error {
  constructor(input: string) {
    super(`Unsupported package source "${input}": only npm is supported in this version.`);
    this.name = "UnsupportedSourceError";
  }
}

export class NpmPackageNotFoundError extends Error {
  constructor(spec: NpmPackageSpec) {
    super(`npm package not found: ${formatPackageSpec(spec)}`);
    this.name = "NpmPackageNotFoundError";
  }
}

const NAME_PATTERN = /^(?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/;
const VERSION_PATTERN = /^[\w.+^~<>=*|-]+$/;

function splitNameAndVersion(input: string): { name: string; version: string | undefined } {
  const at = input.lastIndexOf("@");
  if (at <= 0) return { name: input, version: undefined };
  return { name: input.slice(0, at), version: input.slice(at + 1) };
}

export function parsePackageSpec(input: string): NpmPackageSpec {
  const text = input.trim();
  if (text === "") throw new UnsupportedSourceError(input);
  const { name, version } = splitNameAndVersion(text);
  if (!NAME_PATTERN.test(name.toLowerCase()) || name !== name.toLowerCase()) throw new UnsupportedSourceError(input);
  if (version === undefined) return { name };
  if (!VERSION_PATTERN.test(version)) throw new UnsupportedSourceError(input);
  return { name, version };
}

export function formatPackageSpec(spec: NpmPackageSpec): string {
  return spec.version === undefined ? spec.name : `${spec.name}@${spec.version}`;
}

export function isNotFoundOutput(stderr: string): boolean {
  return /\bE404\b|404 Not Found/i.test(stderr);
}

export function packageDirFor(installRoot: string, name: string): string {
  return path.join(installRoot, "node_modules", ...name.split("/"));
}

export async function readInstalledVersion(packageDir: string): Promise<string> {
  const raw = await readFile(path.join(packageDir, "package.json"), "utf8");
  const version = (JSON.parse(raw) as { version?: unknown }).version;
  if (typeof version !== "string" || version === "") {
    throw new Error(`Installed package at ${packageDir} has no version in package.json`);
  }
  return version;
}

// npm installs into the nearest ancestor that has a package.json, which would be the Reanimator repo itself.
async function ensureStagingManifest(dir: string): Promise<void> {
  try {
    await writeFile(path.join(dir, "package.json"), JSON.stringify({ name: "reanimator-staging", private: true }), { flag: "wx" });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
}
/** Installing a package with many dependencies can take far longer than one Sandbox call batch. */
export const INSTALL_TIMEOUT_MS = 120_000;

export interface PackageSourceOptions {
  installTimeoutMs?: number;
}

export function createPackageSource(sandbox: Sandbox, options: PackageSourceOptions = {}): PackageSource {
  const installTimeoutMs = options.installTimeoutMs ?? INSTALL_TIMEOUT_MS;
  return {
    async acquire(spec, dir) {
      await mkdir(dir, { recursive: true });
      await ensureStagingManifest(dir);
      // Relative prefix: on Windows runNpm rejects backslashes in arguments.
      const args = [...buildInstallArgs(spec.name, spec.version ?? "latest"), "--prefix", "."];
      const result = await sandbox.runNpm(args, dir, { overallTimeoutMs: installTimeoutMs });
      if (result.terminatedBy === "overall-timeout") {
        throw new Error(`npm install timed out after ${installTimeoutMs / 1000} s for ${formatPackageSpec(spec)}`);
      }
      if (result.exitCode !== 0) {
        if (isNotFoundOutput(result.stderr)) throw new NpmPackageNotFoundError(spec);
        throw new Error(`npm install failed for ${formatPackageSpec(spec)}: ${result.stderr.trim()}`);
      }
      const packageDir = packageDirFor(dir, spec.name);
      const version = await readInstalledVersion(packageDir);
      return { name: spec.name, version, installRoot: dir, packageDir };
    },
  };
}
