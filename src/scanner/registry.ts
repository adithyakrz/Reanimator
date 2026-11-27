import type { RegistryData } from './scanner.js';

export type RegistryResult =
  | { ok: true; data: RegistryData }
  | { ok: false; reason: 'timeout' | 'registry-error' | 'unparseable' };

export interface RegistryClient {
  getPackument(name: string, timeoutMs: number): Promise<RegistryResult>;
}

export const DEFAULT_REGISTRY_URL = 'https://registry.npmjs.org';

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function parsePackument(name: string, body: string): RegistryResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return { ok: false, reason: 'unparseable' };
  }
  if (!isRecord(parsed) || !isRecord(parsed.versions) || !isRecord(parsed.time)) {
    return { ok: false, reason: 'unparseable' };
  }
  const time: Record<string, string> = {};
  for (const [key, value] of Object.entries(parsed.time)) {
    if (typeof value === 'string') time[key] = value;
  }
  const versions: Record<string, { deprecated?: string }> = {};
  for (const [version, meta] of Object.entries(parsed.versions)) {
    const deprecated = isRecord(meta) ? meta.deprecated : undefined;
    versions[version] = typeof deprecated === 'string' ? { deprecated } : {};
  }
  const dataName = typeof parsed.name === 'string' ? parsed.name : name;
  return { ok: true, data: { name: dataName, versions, time } };
}

function packumentUrl(baseUrl: string, name: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/${name.replace('/', '%2f')}`;
}

export function createHttpRegistryClient(baseUrl: string = DEFAULT_REGISTRY_URL): RegistryClient {
  return {
    async getPackument(name, timeoutMs) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const response = await fetch(packumentUrl(baseUrl, name), { signal: controller.signal });
        if (!response.ok) return { ok: false, reason: 'registry-error' };
        return parsePackument(name, await response.text());
      } catch {
        if (controller.signal.aborted) return { ok: false, reason: 'timeout' };
        return { ok: false, reason: 'registry-error' };
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
