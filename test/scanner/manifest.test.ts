import { describe, expect, it } from 'vitest';
import { ManifestError, parseManifest, readManifestFile } from '../../src/scanner/manifest.js';

describe('parseManifest', () => {
  it('reads all three package.json dependency fields', () => {
    const deps = parseManifest(
      'x/package.json',
      JSON.stringify({ dependencies: { a: '^1.0.0' }, devDependencies: { b: '2' }, optionalDependencies: { c: '*' } }),
    );
    expect(deps.map((d) => `${d.name}@${d.versionSpec}`)).toEqual(['a@^1.0.0', 'b@2', 'c@*']);
    expect(deps.every((d) => !d.resolved)).toBe(true);
  });

  it('reads lockfile v3 packages, skipping root and using node_modules segment', () => {
    const deps = parseManifest(
      'package-lock.json',
      JSON.stringify({
        lockfileVersion: 3,
        packages: {
          '': { name: 'root', version: '1.0.0' },
          'node_modules/a': { version: '1.0.0' },
          'node_modules/a/node_modules/@s/b': { version: '2.0.0' },
          'node_modules/alias': { name: 'real', version: '3.0.0' },
        },
      }),
    );
    expect(deps.map((d) => `${d.name}@${d.versionSpec}`)).toEqual(['a@1.0.0', '@s/b@2.0.0', 'real@3.0.0']);
    expect(deps.every((d) => d.resolved)).toBe(true);
  });

  it('reads nested v1 dependencies and de-duplicates v2 overlap', () => {
    const deps = parseManifest(
      'package-lock.json',
      JSON.stringify({
        lockfileVersion: 2,
        packages: { 'node_modules/a': { version: '1.0.0' } },
        dependencies: { a: { version: '1.0.0', dependencies: { a: { version: '2.0.0' } } } },
      }),
    );
    expect(deps.map((d) => `${d.name}@${d.versionSpec}`)).toEqual(['a@1.0.0', 'a@2.0.0']);
  });

  it('returns empty list for valid JSON without recognized fields', () => {
    expect(parseManifest('package.json', '{}')).toEqual([]);
    expect(parseManifest('package-lock.json', '[]')).toEqual([]);
  });

  it('throws typed errors naming the path', () => {
    expect(() => parseManifest('d/foo.json', '{}')).toThrow(ManifestError);
    try {
      parseManifest('d/package.json', '{nope');
      expect.unreachable();
    } catch (e) {
      const err = e as ManifestError;
      expect(err.kind).toBe('invalid-json');
      expect(err.message).toContain('not valid JSON');
      expect(err.message).toContain('d/package.json');
    }
  });

  it('readManifestFile throws missing for absent file', async () => {
    await expect(readManifestFile('nope/package.json')).rejects.toMatchObject({
      kind: 'missing',
      path: 'nope/package.json',
    });
  });
});
