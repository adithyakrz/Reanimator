import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { fileDiff, MAX_DIFF_FILE_BYTES, NOT_SHOWN, splitLines, unifiedDiff } from "../../src/patcher/unified-diff.js";

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

function applyHunks(oldText: string, diff: string): string {
  const source = splitLines(oldText);
  const lines = diff.split("\n");
  const out: string[] = [];
  let cursor = 0;
  let i = 2;
  while (i < lines.length && lines[i] !== "") {
    const header = /^@@ -(\d+),(\d+) \+\d+,\d+ @@$/.exec(lines[i]!);
    if (header === null) throw new Error(`bad hunk header: ${lines[i]}`);
    const oldStart = Number(header[1]);
    const oldCount = Number(header[2]);
    const firstOld = oldCount === 0 ? oldStart : oldStart - 1;
    out.push(...source.slice(cursor, firstOld));
    cursor = firstOld;
    i++;
    while (i < lines.length && lines[i] !== "" && !lines[i]!.startsWith("@@")) {
      const kind = lines[i]![0];
      const noNewline = lines[i + 1] === "\\ No newline at end of file";
      const line = lines[i]!.slice(1) + (noNewline ? "" : "\n");
      if (kind === " " || kind === "-") {
        expect(source[cursor]).toBe(line);
        cursor++;
      }
      if (kind === " " || kind === "+") out.push(line);
      i += noNewline ? 2 : 1;
    }
  }
  return [...out, ...source.slice(cursor)].join("");
}

describe("unified diff", () => {
  it("shows an added file against /dev/null", () => {
    const diff = fileDiff({ path: "esm/index.mjs", before: null, after: bytes("a\nb\n") });
    expect(diff).toBe("--- /dev/null\n+++ b/esm/index.mjs\n@@ -0,0 +1,2 @@\n+a\n+b\n");
  });

  it("shows a removed file against /dev/null", () => {
    const diff = fileDiff({ path: "old.js", before: bytes("x\n"), after: null });
    expect(diff).toBe("--- a/old.js\n+++ /dev/null\n@@ -1,1 +0,0 @@\n-x\n");
  });

  it("keeps three lines of context around a modified line", () => {
    const before = "1\n2\n3\n4\n5\n6\n7\n8\n9\n";
    const after = "1\n2\n3\n4\nFIVE\n6\n7\n8\n9\n";
    const diff = fileDiff({ path: "package.json", before: bytes(before), after: bytes(after) });
    expect(diff).toBe("--- a/package.json\n+++ b/package.json\n@@ -2,7 +2,7 @@\n 2\n 3\n 4\n-5\n+FIVE\n 6\n 7\n 8\n");
  });

  it("splits distant changes into separate hunks", () => {
    const before = Array.from({ length: 20 }, (_, i) => `${i}\n`).join("");
    const after = before.replace("2\n", "two\n").replace("17\n", "seventeen\n");
    const diff = fileDiff({ path: "f", before: bytes(before), after: bytes(after) });
    expect(diff.match(/^@@/gm)).toHaveLength(2);
  });

  it("marks a last line without a newline", () => {
    const diff = fileDiff({ path: "f", before: bytes("a"), after: bytes("b") });
    expect(diff).toBe("--- a/f\n+++ b/f\n@@ -1,1 +1,1 @@\n-a\n\\ No newline at end of file\n+b\n\\ No newline at end of file\n");
  });

  it("prints nothing for identical input", () => {
    expect(fileDiff({ path: "f", before: bytes("same\n"), after: bytes("same\n") })).toBe("");
    expect(unifiedDiff([])).toBe("");
  });

  it("falls back for binary and very large files", () => {
    const binary = fileDiff({ path: "img.png", before: null, after: new Uint8Array([0x89, 0x50, 0, 1]) });
    expect(binary).toBe(`--- /dev/null\n+++ b/img.png\n${NOT_SHOWN}\n`);
    const large = fileDiff({ path: "big.js", before: bytes("a\n"), after: bytes("b\n".repeat(MAX_DIFF_FILE_BYTES)) });
    expect(large).toContain(NOT_SHOWN);
  });

  it("concatenates files in order", () => {
    const diff = unifiedDiff([
      { path: "a", before: null, after: bytes("1\n") },
      { path: "b", before: bytes("2\n"), after: bytes("3\n") },
    ]);
    expect(diff.indexOf("+++ b/a")).toBeLessThan(diff.indexOf("+++ b/b"));
  });

  it("round-trips: applying the hunks to the old text gives the new text", () => {
    const line = fc.constantFrom("a", "b", "c", "{", "}", "  x: 1,", "");
    const text = fc.tuple(fc.array(line, { maxLength: 30 }), fc.boolean()).map(([ls, endNl]) => (ls.length === 0 ? "" : ls.join("\n") + (endNl ? "\n" : "")));
    fc.assert(
      fc.property(text, text, (before, after) => {
        const diff = fileDiff({ path: "f", before: bytes(before), after: bytes(after) });
        if (before === after) expect(diff).toBe("");
        else expect(applyHunks(before, diff)).toBe(after);
      }),
      { numRuns: 300 },
    );
  });
});
