import semver from 'semver';
import { parseManifest, readManifestFile, type ManifestDependency } from './manifest.js';
import { createHttpRegistryClient, type RegistryClient, type RegistryResult } from './registry.js';

export const DEFAULT_STALENESS_DAYS = 730;
export const DEFAULT_REGISTRY_CONCURRENCY = 8;
export const REGISTRY_TIMEOUT_MS = 10_000;

const MS_PER_DAY = 86_400_000;
const NON_VERSION_TIME_KEYS = new Set(['created', 'modified']);

export type ScanReason = 'deprecated' | 'stale';

export interface ScanEntry {
  name: string;
  resolvedVersion: string | null;
  lastPublish: string | null;
  status: 'ok' | 'deprecated' | 'stale' | 'unknown';
  reasons: ScanReason[];
  unknownReason?: 'timeout' | 'registry-error' | 'unparseable' | 'unresolvable-version';
}

export interface RegistryData {
  name: string;
  versions: Record<string, { deprecated?: string }>;
  time: Record<string, string>;
}

function latestPublish(time: Record<string, string>): Date | null {
  let latest: Date | null = null;
  for (const [key, value] of Object.entries(time)) {
    if (NON_VERSION_TIME_KEYS.has(key)) continue;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) continue;
    if (latest === null || date.getTime() > latest.getTime()) latest = date;
  }
  return latest;
}

function isDeprecated(data: RegistryData, version: string): boolean {
  const deprecated = data.versions[version]?.deprecated;
  return typeof deprecated === 'string' && deprecated.length > 0;
}

function isStale(lastPublish: Date | null, thresholdDays: number, now: Date): boolean {
  if (lastPublish === null) return false;
  return now.getTime() - lastPublish.getTime() > thresholdDays * MS_PER_DAY;
}

function statusFor(reasons: ScanReason[]): ScanEntry['status'] {
  if (reasons.includes('deprecated')) return 'deprecated';
  if (reasons.includes('stale')) return 'stale';
  return 'ok';
}

export function classify(
  data: RegistryData,
  version: string,
  thresholdDays: number,
  now: Date,
): Pick<ScanEntry, 'status' | 'reasons' | 'lastPublish'> {
  const lastPublish = latestPublish(data.time);
  const reasons: ScanReason[] = [];
  if (isDeprecated(data, version)) reasons.push('deprecated');
  if (isStale(lastPublish, thresholdDays, now)) reasons.push('stale');
  return {
    status: statusFor(reasons),
    reasons,
    lastPublish: lastPublish ? lastPublish.toISOString() : null,
  };
}

export type ManifestSource =
  | { kind: 'path'; path: string }
  | { kind: 'content'; filename: string; content: string };

export interface ScanOptions {
  stalenessThresholdDays?: number;
  now?: Date;
  registry?: RegistryClient;
  concurrency?: number;
}

export interface ScanResult {
  manifestPath: string;
  scannedAt: string;
  stalenessThresholdDays: number;
  dependencies: ScanEntry[];
  flaggedCount: number;
}

export interface Scanner {
  scan(source: ManifestSource, options?: ScanOptions): Promise<ScanResult>;
}

function unknownEntry(
  name: string,
  unknownReason: NonNullable<ScanEntry['unknownReason']>,
  resolvedVersion: string | null = null,
): ScanEntry {
  return { name, resolvedVersion, lastPublish: null, status: 'unknown', reasons: [], unknownReason };
}

function resolveVersion(dep: ManifestDependency, data: RegistryData): string | null {
  if (dep.resolved) return dep.versionSpec;
  if (semver.validRange(dep.versionSpec) === null) return null;
  return semver.maxSatisfying(Object.keys(data.versions), dep.versionSpec);
}

function entryFor(
  dep: ManifestDependency,
  result: RegistryResult,
  thresholdDays: number,
  now: Date,
): ScanEntry {
  if (!result.ok) return unknownEntry(dep.name, result.reason, dep.resolved ? dep.versionSpec : null);
  const version = resolveVersion(dep, result.data);
  if (version === null) return unknownEntry(dep.name, 'unresolvable-version');
  return { name: dep.name, resolvedVersion: version, ...classify(result.data, version, thresholdDays, now) };
}

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return results;
}

function dedupeEntries(entries: ScanEntry[]): ScanEntry[] {
  const seen = new Set<string>();
  return entries.filter((e) => {
    const key = `${e.name}@${e.resolvedVersion ?? ''}`;
    if (e.resolvedVersion !== null) {
      if (seen.has(key)) return false;
      seen.add(key);
    }
    return true;
  });
}

async function loadManifest(source: ManifestSource): Promise<{ path: string; deps: ManifestDependency[] }> {
  if (source.kind === 'content') {
    return { path: source.filename, deps: parseManifest(source.filename, source.content) };
  }
  const content = await readManifestFile(source.path);
  return { path: source.path, deps: parseManifest(source.path, content) };
}

export async function scan(source: ManifestSource, options: ScanOptions = {}): Promise<ScanResult> {
  const thresholdDays = options.stalenessThresholdDays ?? DEFAULT_STALENESS_DAYS;
  const now = options.now ?? new Date();
  const registry = options.registry ?? createHttpRegistryClient();
  const { path, deps } = await loadManifest(source);

  const cache = new Map<string, Promise<RegistryResult>>();
  const lookup = (name: string): Promise<RegistryResult> => {
    let pending = cache.get(name);
    if (pending === undefined) {
      pending = registry.getPackument(name, REGISTRY_TIMEOUT_MS).catch(
        (): RegistryResult => ({ ok: false, reason: 'registry-error' }),
      );
      cache.set(name, pending);
    }
    return pending;
  };

  const entries = await mapWithConcurrency(deps, options.concurrency ?? DEFAULT_REGISTRY_CONCURRENCY, async (dep) =>
    entryFor(dep, await lookup(dep.name), thresholdDays, now),
  );
  const dependencies = dedupeEntries(entries);
  const flaggedCount = dependencies.filter((e) => e.status === 'deprecated' || e.status === 'stale').length;
  return {
    manifestPath: path,
    scannedAt: now.toISOString(),
    stalenessThresholdDays: thresholdDays,
    dependencies,
    flaggedCount,
  };
}

export const scanner: Scanner = { scan };
