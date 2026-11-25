import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { diffTrees } from "../../src/patcher/tree-diff.js";
import type { FileHashMap } from "../../src/patcher/tree-diff.js";

const pathArb = fc.stringMatching(/^[a-z]{1,3}(\/[a-z]{1,3}){0,2}\.js$/);
const hashArb = fc.constantFrom("h1", "h2", "h3");
const mapArb = fc.dictionary(pathArb, hashArb, { maxKeys: 10 });

describe("patch summary accuracy", () => {
  // Feature: reanimator, Property 21: Patch summary matches the actual change
  // **Validates: Requirements 5.5**
  it("summary added/modified/removed exactly match the real differences", () => {
    fc.assert(
      fc.property(mapArb, mapArb, (before: FileHashMap, after: FileHashMap) => {
        const s = diffTrees(before, after);
        const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
        const expAdded = [...keys].filter((k) => !(k in before) && k in after);
        const expRemoved = [...keys].filter((k) => k in before && !(k in after));
        const expModified = [...keys].filter((k) => k in before && k in after && before[k] !== after[k]);
        expect([...s.added].sort()).toEqual(expAdded.sort());
        expect([...s.removed].sort()).toEqual(expRemoved.sort());
        expect([...s.modified].sort()).toEqual(expModified.sort());

        const all = [...s.added, ...s.modified, ...s.removed];
        expect(new Set(all).size).toBe(all.length);
        for (const k of keys) {
          const unchanged = k in before && k in after && before[k] === after[k];
          if (unchanged) expect(all).not.toContain(k);
        }
      }),
      { numRuns: 100 },
    );
  });
});
