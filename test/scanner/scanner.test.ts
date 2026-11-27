import { describe, expect, it } from 'vitest';
import { parseManifest } from '../../src/scanner/manifest.js';
import {
  classify,
  DEFAULT_STALENESS_DAYS,
  REGISTRY_TIMEOUT_MS,
  scan,
  type RegistryData,
} from '../../src/scanner/scanner.js';
import { createFakeRegistryClient } from '../doubles/fake-registry-client.js';

const NOW = new Date('2024-01-01T00:00:00.000Z');
const DAY_MS = 86_400_000;

function daysAgo(days: number): string {
  return new Date(NOW.getTime() - days * DAY_MS).toISOString();
}

function packument(name: string, publishedDaysAgo: number): RegistryData {
  return { name, versions: { '1.0.0': {} }, time: { created: daysAgo(5000), '1.0.0': daysAgo(publishedDaysAgo) } };
}

describe('scanner defaults', () => {
  it('uses a 730 day staleness threshold and a 10 second registry timeout', () => {
    expect(DEFAULT_STALENESS_DAYS).toBe(730);
    expect(REGISTRY_TIMEOUT_MS).toBe(10_000);
  });

  it('applies the default threshold when none is supplied', async () => {
    const registry = createFakeRegistryClient({
      old: { ok: true, data: packument('old', 731) },
      fresh: { ok: true, data: packument('fresh', 729) },
    });
    const result = await scan(
      { kind: 'content', filename: 'package.json', content: JSON.stringify({ dependencies: { old: '1.0.0', fresh: '1.0.0' } }) },
      { registry, now: NOW },
    );
    expect(result.stalenessThresholdDays).toBe(730);
    expect(result.dependencies.map((d) => [d.name, d.status])).toEqual([
      ['old', 'stale'],
      ['fresh', 'ok'],
    ]);
  });
});

describe('user-supplied staleness threshold', () => {
  it('overrides the default in scan', async () => {
    const registry = createFakeRegistryClient({ pkg: { ok: true, data: packument('pkg', 100) } });
    const source = { kind: 'content', filename: 'package.json', content: JSON.stringify({ dependencies: { pkg: '1.0.0' } }) } as const;

    const strict = await scan(source, { registry, now: NOW, stalenessThresholdDays: 30 });
    expect(strict.stalenessThresholdDays).toBe(30);
    expect(strict.dependencies[0]?.status).toBe('stale');
    expect(strict.flaggedCount).toBe(1);

    const lenient = await scan(source, { registry, now: NOW });
    expect(lenient.dependencies[0]?.status).toBe('ok');
    expect(lenient.flaggedCount).toBe(0);
  });

  it('overrides the default in classify', () => {
    const data = packument('pkg', 100);
    expect(classify(data, '1.0.0', 99, NOW).reasons).toEqual(['stale']);
    expect(classify(data, '1.0.0', 100, NOW).reasons).toEqual([]);
    expect(classify(data, '1.0.0', DEFAULT_STALENESS_DAYS, NOW).reasons).toEqual([]);
  });
});

describe('manifest with no recognized fields', () => {
  const content = JSON.stringify({ name: 'x', version: '1.0.0', scripts: { test: 'vitest' } });

  it('parses to an empty dependency list', () => {
    expect(parseManifest('package.json', content)).toEqual([]);
  });

  it('scans to zero dependencies without contacting the registry', async () => {
    const registry = createFakeRegistryClient({});
    const result = await scan({ kind: 'content', filename: 'package.json', content }, { registry, now: NOW });
    expect(result.dependencies).toEqual([]);
    expect(result.flaggedCount).toBe(0);
    expect(registry.calls).toEqual([]);
  });
});
