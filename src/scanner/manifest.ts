import { readFile } from 'node:fs/promises';

export type ManifestField = 'dependencies' | 'devDependencies' | 'optionalDependencies' | 'lockfile';

export interface ManifestDependency {
  name: string;
  /** Version range for package.json, resolved version for package-lock.json. */
  versionSpec: string;
  /** True when versionSpec is an exact resolved version (lockfile entries). */
  resolved: boolean;
  field: ManifestField;
}

export type ManifestErrorKind = 'missing' | 'invalid-json' | 'unsupported-name';

export class ManifestError extends Error {
  constructor(
    public kind: ManifestErrorKind,
    public path: string,
  ) {
    super(manifestErrorMessage(kind, path));
    this.name = 'ManifestError';
  }
}

function manifestErrorMessage(kind: ManifestErrorKind, path: string): string {
  switch (kind) {
    case 'missing':
      return `Manifest file does not exist: ${path}`;
    case 'invalid-json':
      return `Manifest file is not valid JSON: ${path}`;
    case 'unsupported-name':
      return `Unsupported manifest file name (only package.json and package-lock.json are accepted): ${path}`;
  }
}

const PACKAGE_JSON_FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies'] as const;

export function baseName(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] ?? '';
}

export function isSupportedManifestName(path: string): boolean {
  const base = baseName(path);
  return base === 'package.json' || base === 'package-lock.json';
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function fromPackageJson(root: Record<string, unknown>): ManifestDependency[] {
  const out: ManifestDependency[] = [];
  for (const field of PACKAGE_JSON_FIELDS) {
    const section = root[field];
    if (!isRecord(section)) continue;
    for (const [name, spec] of Object.entries(section)) {
      if (typeof spec !== 'string') continue;
      out.push({ name, versionSpec: spec, resolved: false, field });
    }
  }
  return out;
}

function nameFromPackagesKey(key: string): string | undefined {
  const marker = 'node_modules/';
  const idx = key.lastIndexOf(marker);
  if (idx === -1) return undefined;
  const name = key.slice(idx + marker.length);
  return name === '' ? undefined : name;
}

function walkLockDependencies(tree: unknown, out: ManifestDependency[]): void {
  if (!isRecord(tree)) return;
  for (const [name, entry] of Object.entries(tree)) {
    if (!isRecord(entry)) continue;
    if (typeof entry.version === 'string') {
      out.push({ name, versionSpec: entry.version, resolved: true, field: 'lockfile' });
    }
    walkLockDependencies(entry.dependencies, out);
  }
}

function fromPackageLock(root: Record<string, unknown>): ManifestDependency[] {
  const out: ManifestDependency[] = [];
  if (isRecord(root.packages)) {
    for (const [key, entry] of Object.entries(root.packages)) {
      if (key === '' || !isRecord(entry)) continue;
      const name = typeof entry.name === 'string' ? entry.name : nameFromPackagesKey(key);
      if (name === undefined || typeof entry.version !== 'string') continue;
      out.push({ name, versionSpec: entry.version, resolved: true, field: 'lockfile' });
    }
  }
  walkLockDependencies(root.dependencies, out);
  return out;
}

function dedupe(deps: ManifestDependency[]): ManifestDependency[] {
  const seen = new Set<string>();
  const out: ManifestDependency[] = [];
  for (const d of deps) {
    const key = `${d.name}@${d.versionSpec}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(d);
  }
  return out;
}

/** Pure: parses manifest content. `filename` may be a path; only its base name is checked. */
export function parseManifest(filename: string, content: string): ManifestDependency[] {
  if (!isSupportedManifestName(filename)) throw new ManifestError('unsupported-name', filename);
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new ManifestError('invalid-json', filename);
  }
  if (!isRecord(parsed)) return [];
  const deps = baseName(filename) === 'package.json' ? fromPackageJson(parsed) : fromPackageLock(parsed);
  return dedupe(deps);
}

/** Reads a manifest file as text, throwing ManifestError('missing', path) when it does not exist. */
export async function readManifestFile(path: string): Promise<string> {
  if (!isSupportedManifestName(path)) throw new ManifestError('unsupported-name', path);
  try {
    return await readFile(path, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') throw new ManifestError('missing', path);
    throw err;
  }
}
