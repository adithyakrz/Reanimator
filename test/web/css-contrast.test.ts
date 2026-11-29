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

interface Declaration {
  selector: string;
  property: string;
  token: string;
}

interface PairRow {
  selector: string;
  property: string;
  token: string;
  against: string[];
  min: number;
}

const TRACKED = new Set(["color", "background", "stroke", "fill", "outline"]);

function parseRules(source: string): { selector: string; body: string }[] {
  const rules: { selector: string; body: string }[] = [];
  let i = 0;
  while (i < source.length) {
    const open = source.indexOf("{", i);
    if (open < 0) break;
    let depth = 1;
    let close = open + 1;
    while (close < source.length && depth > 0) {
      if (source[close] === "{") depth++;
      if (source[close] === "}") depth--;
      close++;
    }
    const prelude = source.slice(i, open).trim().replace(/\s+/g, " ");
    const body = source.slice(open + 1, close - 1);
    if (prelude.startsWith("@media")) rules.push(...parseRules(body));
    else if (!prelude.startsWith("@")) rules.push({ selector: prelude, body });
    i = close;
  }
  return rules;
}

function parseDeclarations(source: string): Declaration[] {
  const stripped = source.replace(/\/\*[\s\S]*?\*\//g, "");
  const found: Declaration[] = [];
  for (const { selector, body } of parseRules(stripped)) {
    const normalized = selector.replace(/\s*,\s*/g, ", ");
    for (const part of body.split(";")) {
      const m = /^\s*([\w-]+)\s*:\s*([\s\S]+)$/.exec(part);
      if (!m) continue;
      const property = m[1] === "background-color" ? "background" : m[1];
      const token = /var\(--([\w-]+)\)/.exec(m[2])?.[1];
      if (TRACKED.has(property) && token) found.push({ selector: normalized, property, token });
    }
  }
  return found;
}

const rowKey = (r: { selector: string; property: string }): string => `${r.selector} | ${r.property}`;

function findUnlisted(source: string, rows: PairRow[]): string[] {
  const listed = new Map(rows.map((r) => [rowKey(r), r.token]));
  return parseDeclarations(source)
    .filter((d) => listed.get(rowKey(d)) !== d.token)
    .map((d) => `${rowKey(d)} = ${d.token}`);
}

const RAISED_SURFACES = ["bg", "panel", "raised"];
const INK_ON_PARCHMENT = ["ink", "ink-pass", "ink-fail", "ink-inconclusive"];

const textPair = (selector: string, fg: string, bg: string): PairRow[] => [
  { selector, property: "color", token: fg, against: [bg], min: TEXT_MIN },
  { selector, property: "background", token: bg, against: [fg], min: TEXT_MIN },
];

const stroke = (selector: string, property: "stroke" | "fill", token: string, against = RAISED_SURFACES): PairRow => ({
  selector,
  property,
  token,
  against,
  min: NON_TEXT_MIN,
});

const colorOnly = (selector: string, token: string, against: string[]): PairRow => ({
  selector,
  property: "color",
  token,
  against,
  min: TEXT_MIN,
});

const backgroundOnly = (selector: string, token: string, against: string[]): PairRow => ({
  selector,
  property: "background",
  token,
  against,
  min: TEXT_MIN,
});

const tokenPairTable: PairRow[] = [
  colorOnly("body", "text", ["bg"]),
  backgroundOnly("body", "bg", ["text", "muted"]),
  colorOnly("h1, h2, h3, h4", "brass-hi", RAISED_SURFACES),
  colorOnly("a", "brass-hi", RAISED_SURFACES),
  { selector: ":focus-visible", property: "outline", token: "focus", against: RAISED_SURFACES, min: NON_TEXT_MIN },
  ...textPair(".skip-link", "on-accent", "brass-hi"),
  backgroundOnly(".site-header, .assembly-line", "panel", ["text", "muted", "brass-hi"]),
  colorOnly(".brand", "brass-hi", ["panel"]),
  colorOnly("nav a", "text", ["panel"]),
  colorOnly(".banner", "fail", ["panel"]),
  backgroundOnly(".banner", "panel", ["fail"]),
  colorOnly(".muted", "muted", RAISED_SURFACES),
  colorOnly(".panel, .gauge, .logview, .tombstone, .step, .disclaimer", "text", ["panel"]),
  backgroundOnly(".panel, .gauge, .logview, .tombstone, .step, .disclaimer", "panel", ["text", "muted"]),
  colorOnly('.gauge[data-state="pass"]', "pass", ["panel"]),
  colorOnly('.gauge[data-state="fail"]', "fail", ["panel"]),
  colorOnly('.gauge[data-state="inconclusive"]', "inconclusive", ["panel"]),
  colorOnly(".badge", "brass-hi", ["raised"]),
  backgroundOnly(".badge", "raised", ["brass-hi"]),
  colorOnly(".badge.pass", "on-accent", ["pass"]),
  backgroundOnly(".badge.pass", "pass", ["on-accent"]),
  colorOnly(".badge.inconclusive", "on-accent", ["amber"]),
  backgroundOnly(".badge.inconclusive", "amber", ["on-accent"]),
  colorOnly(".badge.fail", "parchment", ["crimson"]),
  backgroundOnly(".badge.fail", "crimson", ["parchment"]),
  colorOnly(".chip", "muted", RAISED_SURFACES),
  colorOnly(".btn, .button, button", "on-accent", ["brass-hi"]),
  backgroundOnly(".btn, .button, button", "brass-hi", ["on-accent"]),
  colorOnly(".btn.danger", "parchment", ["crimson"]),
  backgroundOnly(".btn.danger", "crimson", ["parchment"]),
  colorOnly('.btn:disabled, .button:disabled, button:disabled, .btn.danger:disabled, [aria-disabled="true"]', "muted", ["raised"]),
  backgroundOnly('.btn:disabled, .button:disabled, button:disabled, .btn.danger:disabled, [aria-disabled="true"]', "raised", ["muted"]),
  colorOnly(".step-reason", "fail", ["panel"]),
  backgroundOnly(".verdict", "panel", ["pass", "fail", "inconclusive"]),
  colorOnly(".verdict-pass", "pass", ["panel"]),
  colorOnly(".verdict-fail", "fail", ["panel"]),
  colorOnly(".verdict-inconclusive", "inconclusive", ["panel"]),
  colorOnly(".paper", "ink", ["parchment"]),
  backgroundOnly(".paper", "parchment", INK_ON_PARCHMENT),
  colorOnly(".paper h1, .paper h2, .paper h3, .paper h4, .paper a, .paper .muted", "ink", ["parchment"]),
  backgroundOnly(".paper .verdict", "parchment", ["ink-pass", "ink-fail", "ink-inconclusive"]),
  colorOnly(".paper .verdict-pass", "ink-pass", ["parchment"]),
  colorOnly(".paper .verdict-fail", "ink-fail", ["parchment"]),
  colorOnly(".paper .verdict-inconclusive", "ink-inconclusive", ["parchment"]),
  backgroundOnly(".table, table", "panel", ["text", "brass-hi"]),
  colorOnly(".table th, th", "brass-hi", ["raised"]),
  backgroundOnly(".table th, th", "raised", ["brass-hi"]),
  backgroundOnly(".logview .line:hover", "raised", ["text"]),
  stroke(".arc", "stroke", "amber"),
  { selector: "svg text", property: "fill", token: "text", against: RAISED_SURFACES, min: TEXT_MIN },
  stroke(".coil-body, .coil-base", "fill", "brass-dim"),
  stroke(".coil-body, .coil-base", "stroke", "brass"),
  stroke(".electrode", "fill", "brass-hi"),
  stroke(".electrode", "stroke", "brass"),
  stroke(".electrode-charging, .electrode-inconclusive", "fill", "amber"),
  stroke(".electrode-discharging, .electrode-alive", "fill", "phosphor"),
  stroke(".electrode-failed", "fill", "fail"),
  stroke(".tube", "fill", "raised", ["brass-dim"]),
  stroke(".tube", "stroke", "brass-dim"),
  stroke(".tube-amber", "fill", "amber"),
  stroke(".tube-phosphor", "fill", "phosphor"),
  stroke(".tube-amber-dim", "fill", "inconclusive"),
  stroke(".crack", "stroke", "fail"),
  stroke(".gauge-track", "fill", "raised", ["brass-dim"]),
  stroke(".gauge-track", "stroke", "brass-dim"),
  stroke(".gauge-fill, .gauge-brass", "fill", "brass"),
  stroke(".gauge-pass", "fill", "pass"),
  stroke(".gauge-fail, .gauge-stopped", "fill", "fail"),
  stroke(".gauge-warn", "fill", "amber"),
  stroke(".gauge-tick", "stroke", "brass"),
  stroke(".brass-body", "fill", "brass-dim"),
  stroke(".brass-body", "stroke", "brass"),
  stroke(".brass-stroke", "stroke", "brass"),
  stroke(".lens", "fill", "raised", ["brass-hi"]),
  stroke(".lens", "stroke", "brass-hi"),
  stroke(".lens-running", "fill", "amber"),
  stroke(".lens-done", "fill", "phosphor"),
  stroke(".lens-failed", "fill", "fail"),
  stroke(".slide-glass", "fill", "raised", ["brass-dim"]),
  stroke(".slide-glass", "stroke", "brass-dim"),
  stroke(".part-shape", "stroke", "brass"),
  stroke(".part-compared", "fill", "pass"),
  stroke(".part-unprobed", "fill", "raised", ["brass"]),
  stroke(".part-excluded", "stroke", "amber"),
  stroke(".part-mark", "stroke", "on-accent", ["pass"]),
  stroke(".part-excluded .part-mark", "stroke", "amber"),
  stroke(".hatch-line", "stroke", "amber"),
  { selector: ".part-state, .part-more, .slide-empty, .tick-label, .chart-empty, .chart-note", property: "fill", token: "muted", against: RAISED_SURFACES, min: TEXT_MIN },
  stroke(".graticule", "stroke", "brass-dim"),
  stroke(".trace", "stroke", "phosphor"),
  stroke(".trace-fail", "stroke", "fail"),
  stroke(".tick-pass-mark", "fill", "pass"),
  stroke(".tick-fail-mark", "stroke", "fail"),
  stroke(".table-top", "fill", "raised", ["brass-dim"]),
  stroke(".table-top", "stroke", "brass-dim"),
  stroke(".stitch-line", "stroke", "muted"),
  stroke(".stitch-stitched .stitch-line", "stroke", "pass"),
  stroke(".stitch-stopped .stitch-line", "stroke", "fail"),
  stroke(".arm-line", "stroke", "brass-hi"),
  stroke(".stitch-arm-raised .arm-line", "stroke", "fail"),
  stroke(".cert-paper", "fill", "parchment", ["ink"]),
  stroke(".cert-paper", "stroke", "brass-dim", ["parchment"]),
  stroke(".cert-border, .cert-border-inner", "stroke", "ink", ["parchment"]),
  { selector: ".cert-unsealed, .cert-coverage, .cert-seed, .cert-cases, .cert-disclaimer, .cert-hash-label, .cert-hash, .cert-hash-note", property: "fill", token: "ink", against: ["parchment"], min: TEXT_MIN },
  stroke(".seal-disc", "fill", "ink-pass", ["parchment"]),
  stroke(".seal-disc", "stroke", "ink", ["parchment"]),
  stroke(".cert-seal.verdict-fail .seal-disc", "fill", "ink-fail", ["parchment"]),
  stroke(".cert-seal.verdict-inconclusive .seal-disc", "fill", "ink-inconclusive", ["parchment"]),
  { selector: ".cert-verdict", property: "fill", token: "parchment", against: ["ink-pass", "ink-fail", "ink-inconclusive"], min: TEXT_MIN },
  stroke(".jar-lid", "fill", "brass-dim"),
  stroke(".jar-lid", "stroke", "brass"),
  stroke(".jar-glass", "fill", "raised", ["brass"]),
  stroke(".jar-glass", "stroke", "brass"),
  stroke(".jar-crack", "stroke", "fail"),
  stroke(".jar-glow", "fill", "phosphor"),
  stroke(".jar-warmth", "fill", "amber"),
  { selector: ".jar-verdict", property: "fill", token: "muted", against: RAISED_SURFACES, min: TEXT_MIN },
  stroke(".gauge-dial", "stroke", "brass"),
  stroke(".gauge-needle", "stroke", "brass-hi"),
  stroke(".shelf-board", "fill", "brass-dim"),  stroke(".state-table, .state-machine", "fill", "raised", ["brass-dim"]),
  stroke(".state-table, .state-machine", "stroke", "brass-dim"),
  stroke(".state-leg", "stroke", "brass-dim"),
  stroke(".state-tube-glass, .state-flask, .state-flask-neck", "stroke", "brass"),
  stroke(".state-tube-glow", "fill", "amber"),
  stroke(".state-crack", "stroke", "fail"),
  colorOnly(".state-block", "text", ["panel"]),
  backgroundOnly(".state-block", "panel", ["text"]),
  colorOnly('.state-block[role="alert"]', "fail", ["panel"]),
];

describe("Property 44: every stylesheet class is in the Token_Pair table", () => {
  // Feature: reanimator, Property 44: Every Token_Pair meets its contrast ratio
  // **Validates: Requirements 10.3, 15.4, 15.5, 15.48**
  it("lists every color, background, stroke, fill, and outline pair of the stylesheet", () => {
    expect(findUnlisted(css, tokenPairTable)).toEqual([]);
  });

  it("fails for a pair that is not in the table", () => {
    expect(findUnlisted(`${css}\n.rogue { color: var(--text); background: var(--bg); }`, tokenPairTable)).toEqual([
      ".rogue | color = text",
      ".rogue | background = bg",
    ]);
    expect(findUnlisted(".panel, .gauge, .logview, .tombstone, .step, .disclaimer { color: var(--muted); }", tokenPairTable)).toHaveLength(1);
  });

  it("has no table row that the stylesheet does not use", () => {
    const used = new Set(parseDeclarations(css).map(rowKey));
    expect(tokenPairTable.map(rowKey).filter((k) => !used.has(k))).toEqual([]);
  });

  it("keeps the declared color against the declared background of the same rule", () => {
    const declarations = parseDeclarations(css);
    for (const d of declarations.filter((x) => x.property === "color")) {
      const bg = declarations.find((x) => x.selector === d.selector && x.property === "background");
      if (!bg) continue;
      const row = tokenPairTable.find((r) => rowKey(r) === rowKey(d));
      expect(row?.against, d.selector).toContain(bg.token);
    }
  });

  it.each(tokenPairTable.flatMap((r) => r.against.map((bg): [string, string, string, number] => [rowKey(r), r.token, bg, r.min])))(
    "%s: %s against %s is at least %d:1",
    (_key, token, bg, min) => {
      expect(vars[token], token).toBeDefined();
      expect(vars[bg], bg).toBeDefined();
      expect(contrastRatio(vars[token], vars[bg])).toBeGreaterThanOrEqual(min);
    },
  );

  it("uses a visible focus ring of at least 3:1 on every surface", () => {
    for (const bg of surfaces) expect(contrastRatio(vars.focus, vars[bg])).toBeGreaterThanOrEqual(NON_TEXT_MIN);
  });
});
