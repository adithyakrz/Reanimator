import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(join(__dirname, "..", "..", "src", "web", "styles.css"), "utf8");

function parseVariables(source: string): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const m of source.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)) {
    vars[m[1]] = m[2];
  }
  return vars;
}

function channel(value: number): number {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}

function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const vars = parseVariables(css);

const textOnBackground: [string, string][] = [
  ["text", "bg"],
  ["text", "panel"],
  ["muted", "bg"],
  ["muted", "panel"],
  ["accent", "bg"],
  ["accent", "panel"],
  ["fail", "bg"],
  ["fail", "panel"],
  ["pass", "panel"],
  ["inconclusive", "panel"],
  ["on-accent", "accent"],
];

describe("stylesheet colour contrast", () => {
  it("defines every colour variable used by the pairs", () => {
    for (const name of textOnBackground.flat()) {
      expect(vars[name], name).toBeDefined();
    }
  });

  it("computes known reference ratios", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrastRatio("#777777", "#777777")).toBeCloseTo(1, 5);
  });

  it.each(textOnBackground)("%s on %s has a ratio of at least 4.5:1", (fg, bg) => {
    expect(contrastRatio(vars[fg], vars[bg])).toBeGreaterThanOrEqual(4.5);
  });
});
