import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { isDualPackage, patchPackageJson, type PackageJson } from "../../src/patcher/patcher.js";

const word = fc.stringMatching(/^[a-z]{1,8}$/);

/** CommonJS-only package.json: no exports map (or a require-only one), never dual. */
const cjsPkgArb: fc.Arbitrary<PackageJson> = fc.record(
  {
    name: word,
    version: fc.constantFrom("1.0.0", "0.2.3", "2.10.1"),
    main: word.map((w) => `./lib/${w}.js`),
    type: fc.constant("commonjs"),
    dependencies: fc.dictionary(word, fc.constant("^1.0.0"), { maxKeys: 3 }),
    exports: fc.oneof(
      fc.constant(undefined),
      fc.record({ ".": fc.record({ require: word.map((w) => `./${w}.js`) }) }),
      word.map((w) => `./${w}.js`),
    ),
  },
  { requiredKeys: ["name"] },
) as fc.Arbitrary<PackageJson>;

const mainArb = fc.oneof(
  word.map((w) => `${w}.js`),
  word.map((w) => `./lib/${w}.js`),
  word.map((w) => `.\\lib\\${w}.js`),
);

describe("dual package result", () => {
  // Feature: reanimator, Property 18: Patched package.json is a Dual_Package, and patching is idempotent in effect
  // **Validates: Requirements 5.2, 5.6**
  it("patched package.json is a Dual_Package with import and require conditions", () => {
    fc.assert(
      fc.property(cjsPkgArb, mainArb, (pkg, main) => {
        expect(isDualPackage(pkg)).toBe(false);
        const patched = patchPackageJson(pkg, main);
        expect(isDualPackage(patched)).toBe(true);
        const root = (patched.exports as Record<string, Record<string, string>>)["."];
        expect(typeof root.import).toBe("string");
        expect(typeof root.require).toBe("string");
      }),
      { numRuns: 100 },
    );
  });

  // Feature: reanimator, Property 18: Patched package.json is a Dual_Package, and patching is idempotent in effect
  it("patching an already patched package.json leaves the exports map unchanged", () => {
    fc.assert(
      fc.property(cjsPkgArb, mainArb, (pkg, main) => {
        const once = patchPackageJson(pkg, main);
        const twice = patchPackageJson(once, main);
        expect(isDualPackage(twice)).toBe(true);
        expect(twice.exports).toEqual(once.exports);
        expect(twice).toEqual(once);
      }),
      { numRuns: 100 },
    );
  });
});
