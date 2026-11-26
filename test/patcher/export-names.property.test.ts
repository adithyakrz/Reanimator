import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { generateEsmWrapper, diffExportNames } from "../../src/patcher/esm-wrapper.js";
import { patchPackageJson } from "../../src/patcher/patcher.js";

/** Parses exported names from wrapper text (never executes it). */
function parseExportedNames(src: string): string[] {
  const names: string[] = [];
  for (const line of src.split("\n")) {
    let m = /^export const ([A-Za-z_$][A-Za-z0-9_$]*) = m\./.exec(line);
    if (m) {
      names.push(m[1]);
      continue;
    }
    m = /^export \{ _+e\d+ as (".*") \};$/.exec(line);
    if (m) {
      names.push(JSON.parse(m[1]) as string);
      continue;
    }
    if (line === "export default m;") names.push("default");
  }
  return names;
}

const nameArb = fc.oneof(
  fc.constantFrom("default", "class", "await", "m", "require", "createRequire", "a-b", "", "with space", "x.y"),
  fc.stringMatching(/^[A-Za-z_$][A-Za-z0-9_$]{0,8}$/),
  fc.string({ maxLength: 8 }),
);
const nameSetArb = fc.uniqueArray(nameArb, { maxLength: 12 });

describe("export name preservation", () => {
  // Feature: reanimator, Property 17: Public export names are preserved
  // **Validates: Requirements 5.3, 5.7**
  it("wrapper exports exactly the given names (plus default) so the diff is empty", () => {
    fc.assert(
      fc.property(nameSetArb, (names) => {
        const exported = parseExportedNames(generateEsmWrapper(names, "lib/index.js"));
        expect(new Set(exported)).toEqual(new Set([...names, "default"]));
        expect(exported.length).toBe(new Set(exported).size);
        expect(diffExportNames(names, exported)).toEqual([]);
      }),
      { numRuns: 100 },
    );
  });

  // Feature: reanimator, Property 17: Public export names are preserved
  it("diffExportNames returns exactly the names missing from the ESM set", () => {
    fc.assert(
      fc.property(nameSetArb, fc.infiniteStream(fc.boolean()), (names, keep) => {
        const flags = keep.take(names.length);
        const kept: string[] = [];
        const removed: string[] = [];
        for (const n of names) (flags.next().value ? kept : removed).push(n);
        expect(diffExportNames(names, kept)).toEqual(removed);
      }),
      { numRuns: 100 },
    );
  });

  // Feature: reanimator, Property 17: Public export names are preserved
  it("patchPackageJson keeps unrelated fields and points require at the original main", () => {
    fc.assert(
      fc.property(fc.stringMatching(/^[a-z]{1,8}$/), fc.stringMatching(/^[a-z]{1,8}$/), (name, file) => {
        const patched = patchPackageJson({ name, main: `./${file}.js` }, `./${file}.js`);
        expect(patched.name).toBe(name);
        expect(patched.exports).toMatchObject({ ".": { import: "./esm/index.mjs", require: `./${file}.js` } });
      }),
      { numRuns: 100 },
    );
  });
});
