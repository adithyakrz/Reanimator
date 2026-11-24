import { cp, mkdir } from "node:fs/promises";
import {
  packageDirFor,
  readInstalledVersion,
  type AcquiredPackage,
  type NpmPackageSpec,
  type PackageSource,
} from "../../src/package/package-source.js";

/** Test double: copies a local fixture directory into <dir>/node_modules/<name> instead of calling npm. */
export class FixturePackageSource implements PackageSource {
  constructor(private readonly fixtureDir: string) {}

  async acquire(spec: NpmPackageSpec, dir: string): Promise<AcquiredPackage> {
    const packageDir = packageDirFor(dir, spec.name);
    await mkdir(packageDir, { recursive: true });
    await cp(this.fixtureDir, packageDir, { recursive: true });
    const version = await readInstalledVersion(packageDir);
    return { name: spec.name, version, installRoot: dir, packageDir };
  }
}
