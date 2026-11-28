import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as fc from "fast-check";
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

const TEXT_MIN = 4.5;
const NON_TEXT_MIN = 3;
const surfaces = ["bg", "panel", "raised", "parchment-panel"];

const onSurfaces = (fg: string, min: number): [string, string, number][] => surfaces.map((bg) => [fg, bg, min]);

const textRows: [string, string, number][] = [
  ...["text", "muted", "brass-hi", "brass", "pass", "inconclusive", "fail"].flatMap((fg) => onSurfaces(fg, TEXT_MIN)),
  ["ink", "parchment", TEXT_MIN],
  ["ink-pass", "parchment", TEXT_MIN],
  ["ink-fail", "parchment", TEXT_MIN],
  ["ink-inconclusive", "parchment", TEXT_MIN],
  ["on-accent", "brass-hi", TEXT_MIN],
  ["on-accent", "brass", TEXT_MIN],
  ["on-accent", "amber", TEXT_MIN],
  ["on-accent", "pass", TEXT_MIN],
  ["parchment", "crimson", TEXT_MIN],
];

const nonTextRows: [string, string, number][] = [
  ...onSurfaces("brass-dim", NON_TEXT_MIN),
  ...["bg", "panel", "raised"].map((bg): [string, string, number] => ["focus", bg, NON_TEXT_MIN]),
  ...["brass", "pass", "fail", "inconclusive"].flatMap((fg) => onSurfaces(fg, NON_TEXT_MIN)),
];

const textForegrounds = new Set(textRows.map(([fg]) => fg));

describe("Property 44: every Token_Pair meets its contrast ratio", () => {
  // Feature: reanimator, Property 44: Every Token_Pair meets its contrast ratio
  // **Validates: Requirements 15.3, 15.4, 15.5, 15.6, 15.48**
  it("defines every token used by the table", () => {
    for (const name of [...textRows, ...nonTextRows].flatMap(([fg, bg]) => [fg, bg])) {
      expect(vars[name], name).toBeDefined();
    }
  });

  it.each([...textRows, ...nonTextRows])("%s on %s is at least %d:1", (fg, bg, min) => {
    expect(contrastRatio(vars[fg], vars[bg])).toBeGreaterThanOrEqual(min);
  });

  it("holds crimson out of every text row and keeps fail as the accessible variant", () => {
    expect(textForegrounds.has("crimson")).toBe(false);
    expect(vars.fail).not.toBe(vars.crimson);
  });

  it("uses only tokens from a text row in color declarations", () => {
    const used = [...css.matchAll(/(?<![-\w])color\s*:\s*([^;}]+)/g)].map((m) => m[1].trim());
    expect(used.length).toBeGreaterThan(0);
    for (const value of used) {
      const token = /^var\(--([\w-]+)\)$/.exec(value)?.[1];
      expect(token !== undefined && textForegrounds.has(token), value).toBe(true);
    }
  });

  // Feature: reanimator, Property 44: Every Token_Pair meets its contrast ratio
  // **Validates: Requirements 15.3, 15.4, 15.5, 15.6, 15.48**
  it("computes a symmetric ratio of at least 1 for any two colours", () => {
    const hex = fc.integer({ min: 0, max: 0xffffff }).map((n) => `#${n.toString(16).padStart(6, "0")}`);
    fc.assert(
      fc.property(hex, hex, (a, b) => {
        expect(contrastRatio(a, b)).toBeGreaterThanOrEqual(1);
        expect(contrastRatio(a, b)).toBeCloseTo(contrastRatio(b, a), 10);
      }),
      { numRuns: 100 },
    );
  });
});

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
