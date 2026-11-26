import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { parseManifest } from '../../src/scanner/manifest';

// Feature: reanimator, Property 22: Manifest extraction and de-duplication
// **Validates: Requirements 1.1, 1.2, 1.3, 1.6, 2.8**

const NUM_RUNS = 100;

const segment = fc.stringMatching(/^[a-z][a-z0-9-]{0,8}$/);
const nameArb = fc.oneof(segment, fc.tuple(segment, segment).map(([s, n]) => `@${s}/${n}`));
const versionArb = fc
  .tuple(fc.nat(20), fc.nat(20), fc.nat(20))
  .map(([a, b, c]) => `${a}.${b}.${c}`);
const rangeArb = fc.oneof(
  versionArb,
  versionArb.map((v) => `^${v}`),
  versionArb.map((v) => `~${v}`),
  fc.constant('*'),
);

type Pair = readonly [string, string];
const pairKey = ([n, v]: Pair): string => `${n}@${v}`;

const pairsArb = fc.uniqueArray(fc.tuple(nameArb, versionArb), {
  selector: pairKey,
  maxLength: 12,
});

const depMapArb = fc.dictionary(nameArb, rangeArb, { maxKeys: 6 });
const FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies'] as const;

function sortedKeys(pairs: readonly Pair[]): string[] {
  return pairs.map(pairKey).sort();
}

/** Groups pairs by name: first version top-level, the rest chained as nested dependencies. */
function buildV1Tree(pairs: readonly Pair[]): Record<string, unknown> {
  const byName = new Map<string, string[]>();
  for (const [n, v] of pairs) byName.set(n, [...(byName.get(n) ?? []), v]);
  const tree: Record<string, unknown> = {};
  for (const [name, versions] of byName) {
    let node: Record<string, unknown> = { version: versions[0] };
    const top = node;
    for (const v of versions.slice(1)) {
      const child: Record<string, unknown> = { version: v };
      node.dependencies = { [name]: child };
      node = child;
    }
    tree[name] = top;
  }
  return tree;
}

function buildPackages(pairs: readonly Pair[]): Record<string, unknown> {
  const packages: Record<string, unknown> = { '': { name: 'root', version: '1.0.0' } };
  const seenNames = new Set<string>();
  pairs.forEach(([n, v], i) => {
    if (!seenNames.has(n)) {
      seenNames.add(n);
      packages[`node_modules/${n}`] = { version: v };
    } else {
      packages[`node_modules/host-${i}/node_modules/${n}`] = { version: v };
    }
  });
  return packages;
}

function buildLock(version: 1 | 2 | 3, pairs: readonly Pair[]): string {
  const lock: Record<string, unknown> = { name: 'root', version: '1.0.0', lockfileVersion: version };
  if (version >= 2) lock.packages = buildPackages(pairs);
  if (version <= 2) lock.dependencies = buildV1Tree(pairs);
  return JSON.stringify(lock);
}

describe('Property 22: Manifest extraction and de-duplication', () => {
  it('package.json: extracts names and ranges from the three dependency fields', () => {
    fc.assert(
      fc.property(depMapArb, depMapArb, depMapArb, (deps, dev, opt) => {
        const manifest = { name: 'x', dependencies: deps, devDependencies: dev, optionalDependencies: opt };
        const result = parseManifest('package.json', JSON.stringify(manifest));
        const expected = new Set<string>();
        for (const map of [deps, dev, opt]) {
          for (const [n, r] of Object.entries(map)) expected.add(`${n}@${r}`);
        }
        expect(result.map(pairKey2).sort()).toEqual([...expected].sort());
        for (const d of result) {
          expect(FIELDS).toContain(d.field);
          expect(d.resolved).toBe(false);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('package.json: a name present in several fields with different ranges is kept once per range', () => {
    fc.assert(
      fc.property(nameArb, versionArb, versionArb, (name, a, b) => {
        fc.pre(a !== b);
        const content = JSON.stringify({ dependencies: { [name]: a }, devDependencies: { [name]: b }, optionalDependencies: { [name]: a } });
        const result = parseManifest('package.json', content);
        expect(result.map(pairKey2).sort()).toEqual([`${name}@${a}`, `${name}@${b}`].sort());
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it.each([1, 2, 3] as const)('package-lock.json lockfileVersion %i: returns exactly the locked (name, version) pairs', (lv) => {
    fc.assert(
      fc.property(pairsArb, (pairs) => {
        const result = parseManifest('package-lock.json', buildLock(lv, pairs));
        expect(result.map(pairKey2).sort()).toEqual(sortedKeys(pairs));
        for (const d of result) expect(d.resolved).toBe(true);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('never returns the same name@version twice, and keeps one entry per distinct version of a name', () => {
    fc.assert(
      fc.property(fc.constantFrom(1, 2, 3) as fc.Arbitrary<1 | 2 | 3>, pairsArb, (lv, pairs) => {
        // lockfileVersion 2 lists every package in both `packages` and `dependencies`, so de-duplication is exercised.
        const content = buildLock(lv, pairs);
        const result = parseManifest('package-lock.json', content);
        const keys = result.map(pairKey2);
        expect(new Set(keys).size).toBe(keys.length);
        const names = new Set(pairs.map(([n]) => n));
        for (const n of names) {
          const expectedVersions = pairs.filter(([pn]) => pn === n).length;
          expect(result.filter((d) => d.name === n).length).toBe(expectedVersions);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('a manifest with no recognized fields yields an empty list', () => {
    const unrecognized = fc.dictionary(
      fc.string({ maxLength: 10 }).filter((k) => !['dependencies', 'devDependencies', 'optionalDependencies', 'packages'].includes(k)),
      fc.jsonValue(),
      { maxKeys: 5 },
    );
    fc.assert(
      fc.property(fc.constantFrom('package.json', 'package-lock.json'), unrecognized, (file, obj) => {
        expect(parseManifest(file, JSON.stringify(obj))).toEqual([]);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});

function pairKey2(d: { name: string; versionSpec: string }): string {
  return `${d.name}@${d.versionSpec}`;
}
