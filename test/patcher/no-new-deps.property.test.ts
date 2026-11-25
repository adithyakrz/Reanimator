import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { patchPackageJson } from "../../src/patcher/patcher.js";
import type { PackageJson } from "../../src/patcher/patcher.js";

const FIELDS = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"] as const;

const depNameArb = fc.oneof(fc.stringMatching(/^[a-z][a-z0-9-]{0,8}$/), fc.stringMatching(/^@[a-z]{1,5}\/[a-z]{1,5}$/));
const rangeArb = fc.oneof(
  fc.constantFrom("*", "latest", "^1.0.0", "~2.3.4", ">=1 <3"),
  fc.tuple(fc.nat(20), fc.nat(20), fc.nat(20)).map(([a, b, c]) => `^${a}.${b}.${c}`),
);
const depsArb = fc.dictionary(depNameArb, rangeArb, { maxKeys: 6 });

const pkgArb = fc
  .record(
    {
      name: fc.stringMatching(/^[a-z]{1,8}$/),
      version: fc.constant("1.0.0"),
      type: fc.constantFrom("commonjs", "module"),
      main: fc.constantFrom("index.js", "./lib/main.js"),
      license: fc.constantFrom("MIT", "ISC"),
      scripts: fc.dictionary(fc.stringMatching(/^[a-z]{1,5}$/), fc.string({ maxLength: 10 }), { maxKeys: 3 }),
      dependencies: depsArb,
      devDependencies: depsArb,
      peerDependencies: depsArb,
      optionalDependencies: depsArb,
    },
    { requiredKeys: [] },
  )
  .map((o) => o as PackageJson);

describe("no new dependencies", () => {
  // Feature: reanimator, Property 19: No new dependencies
  // **Validates: Requirements 5.4**
  it("patched package.json adds no dependency names and leaves dependency fields unchanged", () => {
    fc.assert(
      fc.property(pkgArb, fc.stringMatching(/^[a-z]{1,8}$/), (pkg, file) => {
        const original = structuredClone(pkg);
        const patched = patchPackageJson(pkg, `./${file}.js`);
        for (const field of FIELDS) {
          const before = original[field] ?? {};
          const after = patched[field] ?? {};
          for (const name of Object.keys(after)) expect(Object.keys(before)).toContain(name);
          expect(patched[field]).toEqual(original[field]);
          expect(Object.prototype.hasOwnProperty.call(patched, field)).toBe(
            Object.prototype.hasOwnProperty.call(original, field),
          );
        }
        expect(pkg).toEqual(original);
      }),
      { numRuns: 100 },
    );
  });
});
