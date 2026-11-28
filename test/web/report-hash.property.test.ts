import { createHash } from "node:crypto";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { sha256Hex } from "../../src/web/view-models.js";

const subtle = globalThis.crypto.subtle;
const bytes = fc.uint8Array({ maxLength: 512 });

function toBuffer(data: Uint8Array): ArrayBuffer {
  return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
}

describe("Report_Hash", () => {
  // Feature: reanimator, Property 58: The Report_Hash is the SHA-256 of the exact bytes
  // **Validates: Requirements 15.22, 15.23, 15.24**
  it("equals the node:crypto SHA-256 hex digest, is 64 chars and deterministic", async () => {
    await fc.assert(
      fc.asyncProperty(bytes, async (data) => {
        const hash = await sha256Hex(toBuffer(data), subtle);
        expect(hash).toBe(createHash("sha256").update(data).digest("hex"));
        expect(hash).toMatch(/^[0-9a-f]{64}$/);
        expect(await sha256Hex(toBuffer(data), subtle)).toBe(hash);
      }),
      { numRuns: 100 },
    );
  });

  // Feature: reanimator, Property 58: The Report_Hash is the SHA-256 of the exact bytes
  // **Validates: Requirements 15.22, 15.23, 15.24**
  it("gives different hashes for different bytes", async () => {
    await fc.assert(
      fc.asyncProperty(bytes, bytes, async (a, b) => {
        fc.pre(Buffer.compare(a, b) !== 0);
        expect(await sha256Hex(toBuffer(a), subtle)).not.toBe(await sha256Hex(toBuffer(b), subtle));
      }),
      { numRuns: 100 },
    );
  });

  // Feature: reanimator, Property 58: The Report_Hash is the SHA-256 of the exact bytes
  // **Validates: Requirements 15.22, 15.23, 15.24**
  it("rejects when subtle.digest rejects", async () => {
    const failing = { digest: () => Promise.reject(new Error("no digest")) };
    await expect(sha256Hex(new ArrayBuffer(1), failing)).rejects.toThrow("no digest");
  });
});
