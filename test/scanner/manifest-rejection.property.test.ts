import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { parseManifest, readManifestFile, ManifestError } from '../../src/scanner/manifest';

// Feature: reanimator, Property 23: Invalid manifests are rejected with the path
// **Validates: Requirements 1.4, 1.5, 1.7**

const NUM_RUNS = 100;

const dirSegment = fc.stringMatching(/^[a-z][a-z0-9-]{0,8}$/);
const dirPrefix = fc
  .tuple(fc.constantFrom('/', '\\'), fc.array(dirSegment, { maxLength: 3 }))
  .map(([sep, segs]) => segs.map((s) => s + sep).join(''));
const validBase = fc.constantFrom('package.json', 'package-lock.json');

const invalidJson = fc
  .string({ maxLength: 40 })
  .filter((s) => {
    try {
      JSON.parse(s);
      return false;
    } catch {
      return true;
    }
  });

const badBase = fc
  .oneof(
    fc.stringMatching(/^[A-Za-z0-9._-]{1,20}$/),
    fc.constantFrom('package.json.bak', 'xpackage.json', 'Package.json', 'package-lock.json5', 'yarn.lock'),
  )
  .filter((b) => b !== 'package.json' && b !== 'package-lock.json' && b !== '.' && b !== '..');

function catchError(fn: () => unknown): unknown {
  try {
    fn();
  } catch (e) {
    return e;
  }
  return undefined;
}

describe('Property 23: Invalid manifests are rejected with the path', () => {
  it('invalid JSON with a valid base name throws invalid-json naming the path', () => {
    fc.assert(
      fc.property(dirPrefix, validBase, invalidJson, (dir, base, content) => {
        const path = dir + base;
        const err = catchError(() => parseManifest(path, content));
        expect(err).toBeInstanceOf(ManifestError);
        const e = err as ManifestError;
        expect(e.kind).toBe('invalid-json');
        expect(e.path).toBe(path);
        expect(e.message).toContain(path);
        expect(e.message).toContain('not valid JSON');
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('unsupported base names throw unsupported-name naming the path', () => {
    fc.assert(
      fc.property(dirPrefix, badBase, fc.string({ maxLength: 20 }), (dir, base, content) => {
        const path = dir + base;
        const err = catchError(() => parseManifest(path, content));
        expect(err).toBeInstanceOf(ManifestError);
        const e = err as ManifestError;
        expect(e.kind).toBe('unsupported-name');
        expect(e.path).toBe(path);
        expect(e.message).toContain(path);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('reading a nonexistent manifest file rejects with missing naming the path', async () => {
    await fc.assert(
      fc.asyncProperty(dirSegment, dirSegment, validBase, async (a, b, base) => {
        const path = join(tmpdir(), `reanimator-nonexistent-${a}-${b}`, base);
        const err = await readManifestFile(path).then(
          () => undefined,
          (e: unknown) => e,
        );
        expect(err).toBeInstanceOf(ManifestError);
        const e = err as ManifestError;
        expect(e.kind).toBe('missing');
        expect(e.path).toBe(path);
        expect(e.message).toContain(path);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
