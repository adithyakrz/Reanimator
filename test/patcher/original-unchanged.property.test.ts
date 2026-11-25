import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { sandbox } from "../../src/sandbox/sandbox.js";
import { hashTree } from "../../src/patcher/tree-diff.js";
import { createPatcher } from "../../src/patcher/patcher.js";

type Kind = "cjs" | "dual" | "esm-only";

const nameArb = fc.stringMatching(/^[a-z][a-z0-9]{0,6}$/);
const scenarioArb = fc.record({
  kind: fc.constantFrom<Kind>("cjs", "cjs", "dual", "esm-only"),
  names: fc.uniqueArray(nameArb, { minLength: 1, maxLength: 4 }),
  extra: fc.dictionary(fc.stringMatching(/^[a-z]{1,6}\.txt$/), fc.string({ maxLength: 20 }), { maxKeys: 3 }),
});

describe("original unchanged", () => {
  // Feature: reanimator, Property 20: Original is unchanged
  // **Validates: Requirements 5.1, 5.8**
  it("Patcher.patch never modifies, adds or removes files in the original tree", async () => {
    await fc.assert(
      fc.asyncProperty(scenarioArb, async ({ kind, names, extra }) => {
        const job = await mkdtemp(join(tmpdir(), "orig-unchanged-"));
        try {
          const root = join(job, "original");
          const dir = join(root, "node_modules", "fx");
          await mkdir(dir, { recursive: true });
          const pkg: Record<string, unknown> = { name: "fx", version: "1.0.0", main: "index.js" };
          if (kind === "dual") pkg.exports = { import: "./index.mjs", require: "./index.js" };
          if (kind === "esm-only") pkg.type = "module";
          await writeFile(join(dir, "package.json"), JSON.stringify(pkg));
          await writeFile(join(dir, "index.js"), names.map((n) => `exports.${n}=()=>1;`).join("\n"));
          for (const [f, c] of Object.entries(extra)) await writeFile(join(dir, f), c);

          const original = { name: "fx", version: "1.0.0", installRoot: root, packageDir: dir };
          const before = await hashTree(root);
          const result = await createPatcher().patch(original, job, sandbox);
          const after = await hashTree(root);

          expect(after).toEqual(before);
          expect(Object.keys(after).sort()).toEqual(Object.keys(before).sort());
          if (kind === "dual") expect(result.status).toBe("no-patch");
          else if (kind === "esm-only") expect(result).toMatchObject({ status: "failed", reason: "unsupported-format" });
          else expect(result.status).toBe("patched");
        } finally {
          await rm(job, { recursive: true, force: true });
        }
      }),
      { numRuns: 100 },
    );
  }, 300_000);
});
