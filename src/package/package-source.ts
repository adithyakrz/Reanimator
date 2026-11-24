/**
 * PackageSource: acquires an npm package into a job directory.
 * Installs always run through Sandbox.runNpm with buildInstallArgs, so install scripts never run.
 */
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { buildInstallArgs, type Sandbox } from "../sandbox/sandbox.js";

export interface NpmPackageSpec {
  name: string;
  version?: string;
}

export interface AcquiredPackage {
  name: string;
  version: string;
  /** Directory that contains node_modules/. */
  installRoot: string;
  /** installRoot/node_modules/<name>. */
  packageDir: string;
}

export interface PackageSource {
  /** Installs `name@version` (default: latest) into `dir` and returns the package directory. */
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

/** Splits `name[@version]` at the last "@" that is not the scope marker. */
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

export function createPackageSource(sandbox: Sandbox): PackageSource {
  return {
    async acquire(spec, dir) {
      await mkdir(dir, { recursive: true });
      const args = buildInstallArgs(spec.name, spec.version ?? "latest");
      const result = await sandbox.runNpm(args, dir);
      if (result.terminatedBy === "overall-timeout") {
        throw new Error(`npm install timed out for ${formatPackageSpec(spec)}`);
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
