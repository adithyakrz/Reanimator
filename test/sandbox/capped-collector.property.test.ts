// Feature: reanimator, Property 27: Output cap
// Random testing is evidence, not formal proof.
import { describe, it } from "vitest";
import * as fc from "fast-check";
import { CappedCollector } from "../../src/sandbox/capped-collector";

// Chunks come from unicode strings, passed either as strings or as Buffers,
// so the concatenated input is always valid UTF-8.
const chunk = fc
  .tuple(fc.string({ unit: "binary", maxLength: 30 }), fc.boolean())
  .map(([s, asBuffer]) => (asBuffer ? Buffer.from(s, "utf8") : s));

describe("CappedCollector", () => {
  it("Property 27: Output cap", () => {
    // Feature: reanimator, Property 27: Output cap
    // **Validates: Requirements 7.4**
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 200 }), fc.array(chunk, { maxLength: 20 }), (cap, chunks) => {
        const collector = new CappedCollector(cap);
        for (const c of chunks) collector.push(c);

        const input = Buffer.concat(chunks.map((c) => (typeof c === "string" ? Buffer.from(c, "utf8") : c)));
        const expectedBytes = Math.min(cap, input.length);

        if (collector.bytes > cap) return false;
        if (collector.bytes !== expectedBytes) return false;
        if (collector.truncated !== input.length > cap) return false;

        // Retained text is a prefix of the input. When truncated, a split
        // multi-byte character at the end may be dropped by toString().
        const text = Buffer.from(collector.toString(), "utf8");
        if (!input.subarray(0, text.length).equals(text)) return false;
        if (!collector.truncated) return text.equals(input);
        return text.length <= expectedBytes && expectedBytes - text.length < 4;
      }),
      { numRuns: 100 },
    );
  });
});
