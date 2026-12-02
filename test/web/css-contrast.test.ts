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
  ...["text", "muted", "green", "green-hi", "accent", "pass", "inconclusive", "fail"].flatMap((fg) => onSurfaces(fg, TEXT_MIN)),
  ["ink", "parchment", TEXT_MIN],
  ["ink-pass", "parchment", TEXT_MIN],
  ["ink-fail", "parchment", TEXT_MIN],
  ["ink-inconclusive", "parchment", TEXT_MIN],
  ["on-accent", "green-hi", TEXT_MIN],
  ["on-accent", "accent", TEXT_MIN],
  ["on-accent", "amber", TEXT_MIN],
  ["on-accent", "pass", TEXT_MIN],
  ["parchment", "crimson", TEXT_MIN],
  ["parchment", "parchment-ground", TEXT_MIN],
  ["parchment-muted", "parchment-ground", TEXT_MIN],
  ["pass", "parchment-ground", TEXT_MIN],
  ["fail", "parchment-ground", TEXT_MIN],
  ["inconclusive", "parchment-ground", TEXT_MIN],
  ["pass", "ink-pass", TEXT_MIN],
  ["parchment", "ink-inconclusive", TEXT_MIN],
];

const nonTextRows: [string, string, number][] = [
  ...onSurfaces("brass-dim", NON_TEXT_MIN),
  ...onSurfaces("green-dim", NON_TEXT_MIN),
  ...["bg", "panel", "raised"].map((bg): [string, string, number] => ["focus", bg, NON_TEXT_MIN]),
  ...["brass", "green", "green-hi", "accent", "pass", "fail", "inconclusive"].flatMap((fg) => onSurfaces(fg, NON_TEXT_MIN)),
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
  backgroundOnly("body", "bg", ["text", "muted"]),
  colorOnly("body", "text", ["bg"]),
  colorOnly("h1, h2, h3, h4", "green-hi", RAISED_SURFACES),
  colorOnly("a", "green", RAISED_SURFACES),
  { selector: ":focus-visible", property: "outline", token: "focus", against: RAISED_SURFACES, min: NON_TEXT_MIN },
  backgroundOnly(".skip-link", "green-hi", ["on-accent"]),
  colorOnly(".skip-link", "on-accent", ["green-hi"]),
  backgroundOnly(".site-header, .assembly-line", "panel", ["text", "muted", "green-hi"]),
  colorOnly(".brand", "green-hi", ["panel"]),
  colorOnly("nav a", "text", ["panel"]),
  colorOnly(".brand-link", "green-hi", ["panel"]),
  colorOnly(".lab-state", "muted", ["panel"]),
  colorOnly('.lab-status[data-active="true"] .lab-state', "green-hi", ["panel"]),
  backgroundOnly(".how-step", "raised", ["text", "muted", "green", "green-hi"]),
  stroke(".how-step .grave-glyph", "stroke", "green"),
  colorOnly(".how-numeral", "muted", ["raised"]),
  colorOnly(".how-stages", "green", ["raised"]),
  { selector: ".file-input:focus-visible + .file-button", property: "outline", token: "focus", against: RAISED_SURFACES, min: NON_TEXT_MIN },
  colorOnly(".file-input:disabled + .file-button", "muted", ["panel"]),
  colorOnly(".file-name", "muted", ["panel"]),
  backgroundOnly(".banner", "panel", ["fail"]),
  colorOnly(".banner", "fail", ["panel"]),
  colorOnly(".hero-kicker", "green", ["bg"]),
  colorOnly(".hero-title", "green-hi", ["bg"]),
  colorOnly(".hero-lede", "text", ["bg"]),
  colorOnly(".hero-note", "muted", ["bg"]),
  colorOnly(".muted", "muted", RAISED_SURFACES),
  backgroundOnly(".panel, .gauge, .logview, .tombstone, .step, .disclaimer", "panel", ["text", "muted"]),
  colorOnly(".panel, .gauge, .logview, .tombstone, .step, .disclaimer", "text", ["panel"]),
  stroke(".orn-line", "stroke", "brass"),
  stroke(".orn-fill", "fill", "brass"),
  stroke(".orn-dot", "stroke", "brass"),
  stroke(".orn-dots", "stroke", "brass-dim"),
  colorOnly(".gauge[data-state=\"pass\"]", "pass", ["panel"]),
  colorOnly(".gauge[data-state=\"fail\"]", "fail", ["panel"]),
  colorOnly(".gauge[data-state=\"inconclusive\"]", "inconclusive", ["panel"]),
  colorOnly(".gauge[data-state=\"neutral\"]", "muted", ["panel"]),
  colorOnly(".gauge[data-state=\"settled\"]", "parchment", ["panel"]),
  backgroundOnly(".state-chip", "bg", ["text", "pass", "inconclusive", "fail"]),
  colorOnly(".state-chip", "text", ["bg"]),
  colorOnly(".state-chip[data-state=\"added\"] .chip-state", "pass", ["bg"]),
  colorOnly(".state-chip[data-state=\"modified\"] .chip-state", "inconclusive", ["bg"]),
  colorOnly(".state-chip[data-state=\"removed\"] .chip-state", "fail", ["bg"]),
  backgroundOnly(".badge", "raised", ["green-hi"]),
  colorOnly(".badge", "green-hi", ["raised"]),
  backgroundOnly(".badge.pass", "pass", ["on-accent"]),
  colorOnly(".badge.pass", "on-accent", ["pass"]),
  backgroundOnly(".badge.inconclusive", "amber", ["on-accent"]),
  colorOnly(".badge.inconclusive", "on-accent", ["amber"]),
  backgroundOnly(".badge.fail", "crimson", ["parchment"]),
  colorOnly(".badge.fail", "parchment", ["crimson"]),
  backgroundOnly(".badge.plain", "raised", ["parchment"]),
  colorOnly(".badge.plain", "parchment", ["raised"]),
  colorOnly(".chip", "muted", RAISED_SURFACES),
  colorOnly(".btn, .button, button", "green", RAISED_SURFACES),
  backgroundOnly(".btn:hover, .button:hover, button:hover", "raised", ["green"]),
  backgroundOnly(".btn.primary", "accent", ["on-accent"]),
  colorOnly(".btn.primary", "on-accent", ["accent"]),
  backgroundOnly(".btn.primary:hover", "accent", ["on-accent"]),
  backgroundOnly(".btn.danger", "crimson", ["parchment"]),
  colorOnly(".btn.danger", "parchment", ["crimson"]),
  backgroundOnly(".btn:disabled, .button:disabled, button:disabled, .btn.danger:disabled, .btn.primary:disabled, [aria-disabled=\"true\"]", "raised", ["muted"]),
  colorOnly(".btn:disabled, .button:disabled, button:disabled, .btn.danger:disabled, .btn.primary:disabled, [aria-disabled=\"true\"]", "muted", ["raised"]),
  colorOnly('input[type="text"], input[type="file"], select', "text", ["raised"]),
  backgroundOnly('input[type="text"], input[type="file"], select', "raised", ["text", "muted"]),
  colorOnly("input::placeholder", "muted", ["raised"]),
  colorOnly('input[type="file"]::file-selector-button', "green", ["raised"]),
  colorOnly(".step-reason", "fail", ["panel"]),
  colorOnly(".step-note", "parchment", ["panel"]),
  colorOnly('.stage-card[data-state="settled"] .stage-state', "parchment", ["bg", "panel"]),
  backgroundOnly(".run-stop", "panel", ["parchment"]),
  colorOnly(".run-stop", "parchment", ["panel"]),
  colorOnly(".state-block.stop-settled", "parchment", ["panel"]),
  stroke(".state-settled .state-flask, .state-settled .state-flask-neck, .state-cork, .state-level", "stroke", "parchment-muted"),
  stroke(".stage-tube-settled .tube-glass", "stroke", "parchment-muted"),
  stroke(".stage-tube-settled .tube-fill", "fill", "parchment-muted", ["panel"]),
  { selector: ".nameplate-neutral", property: "fill", token: "parchment", against: ["panel"], min: TEXT_MIN },
  stroke(".grave-settled .grave-stone, .grave-settled .grave-glyph, .grave-settled .grave-mark", "stroke", "parchment-muted"),
  colorOnly(".run-elapsed-label", "muted", ["panel"]),
  colorOnly(".run-elapsed-value", "green-hi", ["panel"]),
  backgroundOnly(".stage-card", "raised", ["text", "muted", "green-hi", "pass", "fail"]),
  colorOnly(".stage-state", "muted", ["raised"]),
  colorOnly('.stage-card[data-state="active"] .stage-state', "green-hi", ["raised"]),
  colorOnly('.stage-card[data-state="done"] .stage-state', "pass", ["raised"]),
  colorOnly('.stage-card[data-state="failed"] .stage-state', "fail", ["raised"]),
  colorOnly(".stage-time", "muted", ["raised"]),
  colorOnly(".stage-activity", "green-hi", ["raised"]),
  backgroundOnly(".stage-lines", "bg", ["text", "inconclusive", "fail", "muted"]),
  colorOnly(".stage-lines", "text", ["bg"]),
  colorOnly('.stage-lines [data-level="warn"]', "inconclusive", ["bg"]),
  colorOnly('.stage-lines [data-level="error"]', "fail", ["bg"]),
  colorOnly(".stage-lines .stage-more", "muted", ["bg"]),
  backgroundOnly(".run-failure", "panel", ["fail"]),
  colorOnly(".run-failure", "fail", ["panel"]),
  backgroundOnly(".latest-log", "bg", ["text", "muted"]),
  colorOnly(".latest-log", "text", ["bg"]),
  colorOnly(".latest-log time, .latest-step", "muted", ["bg"]),
  backgroundOnly(".verdict-banner", "panel", ["text", "muted", "pass", "fail", "inconclusive", "parchment"]),
  colorOnly(".verdict-banner", "text", ["panel"]),
  colorOnly(".verdict-lines .verdict-method", "muted", ["panel"]),
  backgroundOnly(".meaning", "raised", ["text", "muted", "green-hi"]),
  colorOnly(".meaning .build-help", "muted", ["raised"]),
  colorOnly(".term-label", "green-hi", RAISED_SURFACES),
  backgroundOnly(".term-tip", "bg", ["text"]),
  colorOnly(".term-tip", "text", ["bg"]),
  backgroundOnly(".property-detail", "panel", ["text", "muted", "green-hi"]),
  backgroundOnly(".patch-diff", "bg", ["text", "muted", "pass", "fail", "green-hi"]),
  colorOnly(".patch-diff > summary", "green-hi", ["bg"]),
  colorOnly(".diff-line", "text", ["bg"]),
  colorOnly(".diff-line.diff-add", "pass", ["bg"]),
  colorOnly(".diff-line.diff-remove", "fail", ["bg"]),
  colorOnly(".diff-line.diff-hunk, .diff-line.diff-header", "muted", ["bg"]),
  backgroundOnly(".btn.strong", "raised", ["green-hi"]),
  colorOnly(".btn.strong", "green-hi", ["raised"]),
  backgroundOnly(".verdict", "panel", ["pass", "fail", "inconclusive"]),
  colorOnly(".verdict-pass", "pass", ["panel"]),
  colorOnly(".verdict-fail", "fail", ["panel"]),
  colorOnly(".verdict-inconclusive", "inconclusive", ["panel"]),
  colorOnly(".verdict-no-patch", "parchment", ["panel"]),
  colorOnly(".stop-verdict-no-patch", "parchment", ["panel"]),
  colorOnly(".stop-verdict-note", "muted", ["panel"]),
  backgroundOnly(".paper", "parchment", INK_ON_PARCHMENT),
  colorOnly(".paper", "ink", ["parchment"]),
  colorOnly(".paper h1, .paper h2, .paper h3, .paper h4, .paper a, .paper .muted", "ink", ["parchment"]),
  backgroundOnly(".paper .verdict", "parchment", ["ink-pass", "ink-fail", "ink-inconclusive"]),
  colorOnly(".paper .verdict-pass", "ink-pass", ["parchment"]),
  colorOnly(".paper .verdict-fail", "ink-fail", ["parchment"]),
  colorOnly(".paper .verdict-inconclusive", "ink-inconclusive", ["parchment"]),
  backgroundOnly(".table, table", "panel", ["text", "green-hi"]),
  backgroundOnly(".table th, th", "raised", ["green-hi"]),
  colorOnly(".table th, th", "green-hi", ["raised"]),
  backgroundOnly(".logview .line:hover", "raised", ["text"]),
  stroke(".arc", "stroke", "green-hi"),
  stroke(".arc-glow", "stroke", "green"),
  stroke(".state-table, .state-machine", "fill", "raised", ["green-dim"]),
  stroke(".state-table, .state-machine", "stroke", "green-dim"),
  stroke(".state-leg", "stroke", "green-dim"),
  stroke(".state-tube-glass, .state-flask, .state-flask-neck", "stroke", "green"),
  stroke(".state-tube-glow", "fill", "amber"),
  stroke(".state-crack", "stroke", "fail"),
  backgroundOnly(".state-block", "panel", ["text"]),
  colorOnly(".state-block", "text", ["panel"]),
  colorOnly(".state-block[role=\"alert\"]", "fail", ["panel"]),
  { selector: "svg text", property: "fill", token: "text", against: RAISED_SURFACES, min: TEXT_MIN },
  stroke(".eng", "stroke", "green"),
  stroke(".eng-dim", "stroke", "green-dim"),
  stroke(".eng-hatch", "stroke", "green-dim"),
  stroke(".eng-solid", "fill", "green"),
  stroke(".coil-body, .coil-base", "fill", "raised", ["green"]),
  stroke(".coil-body, .coil-base", "stroke", "green"),
  stroke(".electrode", "fill", "raised", ["green-hi"]),
  stroke(".electrode", "stroke", "green-hi"),
  stroke(".electrode-charging, .electrode-inconclusive", "fill", "amber"),
  stroke(".electrode-discharging, .electrode-alive", "fill", "phosphor"),
  stroke(".electrode-failed", "fill", "fail"),
  stroke(".tube", "fill", "raised", ["green-dim"]),
  stroke(".tube", "stroke", "green-dim"),
  stroke(".tube-glass", "fill", "raised", ["green-dim", "amber", "pass", "fail"]),
  stroke(".tube-glass", "stroke", "green-dim"),
  stroke(".stage-tube-running .tube-glass", "stroke", "amber"),
  stroke(".stage-tube-succeeded .tube-glass", "stroke", "pass"),
  stroke(".stage-tube-failed .tube-glass", "stroke", "fail"),
  stroke(".tube-fill", "fill", "amber", ["on-accent"]),
  stroke(".stage-tube-succeeded .tube-fill", "fill", "phosphor", ["on-accent"]),
  stroke(".stage-tube-failed .tube-fill", "fill", "crimson", ["parchment"]),
  stroke(".tube-halo", "fill", "phosphor"),
  stroke(".tube-filament", "stroke", "green-dim"),
  stroke(".tube-shine", "stroke", "text"),
  stroke(".tube-mark", "stroke", "on-accent", ["phosphor"]),
  stroke(".tube-spark", "fill", "on-accent", ["amber"]),
  stroke(".tube-skull .eng", "stroke", "parchment", ["crimson"]),
  stroke(".tube-skull .eng-solid", "fill", "parchment", ["crimson"]),
  stroke(".tube-crack", "stroke", "parchment", ["crimson", "raised"]),
  stroke(".label-plate", "fill", "panel", ["green-dim"]),
  stroke(".label-plate", "stroke", "green-dim"),
  stroke(".plate-rivet", "stroke", "brass"),
  { selector: ".tube-label", property: "fill", token: "text", against: ["panel"], min: TEXT_MIN },
  stroke(".nameplate", "fill", "panel", ["brass"]),
  stroke(".nameplate", "stroke", "brass"),
  stroke(".nameplate-inner", "stroke", "brass-dim"),
  { selector: ".nameplate-muted", property: "fill", token: "muted", against: ["panel"], min: TEXT_MIN },
  { selector: ".nameplate-amber", property: "fill", token: "inconclusive", against: ["panel"], min: TEXT_MIN },
  { selector: ".nameplate-pass", property: "fill", token: "pass", against: ["panel"], min: TEXT_MIN },
  { selector: ".nameplate-fail", property: "fill", token: "fail", against: ["panel"], min: TEXT_MIN },
  stroke(".skull-plate", "fill", "panel", ["green-dim"]),
  stroke(".skull-plate", "stroke", "green-dim"),
  stroke(".grave-glow", "fill", "phosphor"),
  stroke(".grave-stone", "fill", "panel", ["green-dim", "green", "pass", "fail"]),
  stroke(".grave-stone", "stroke", "green-dim"),
  stroke(".grave-running .grave-stone", "stroke", "green"),
  stroke(".grave-succeeded .grave-stone", "stroke", "pass"),
  stroke(".grave-failed .grave-stone", "stroke", "fail"),
  stroke(".grave-inner, .grave-ground", "stroke", "green-dim"),
  stroke(".grave-glyph", "stroke", "green-dim"),
  stroke(".grave-running .grave-glyph", "stroke", "green-hi"),
  stroke(".grave-succeeded .grave-glyph", "stroke", "pass"),
  stroke(".grave-failed .grave-glyph", "stroke", "fail"),
  stroke(".grave-mark", "stroke", "green-dim"),
  stroke(".grave-running .grave-mark", "stroke", "amber"),
  stroke(".grave-succeeded .grave-mark", "stroke", "pass"),
  stroke(".grave-crack", "stroke", "fail"),
  stroke(".grave-skull .eng, .apparatus-skull .eng, .jar-skull .eng, .state-skull .eng", "stroke", "fail"),
  stroke(".grave-skull .eng-solid, .apparatus-skull .eng-solid, .jar-skull .eng-solid, .state-skull .eng-solid", "fill", "fail"),
  stroke(".seal-skull .eng", "stroke", "parchment", ["crimson"]),
  stroke(".seal-skull .eng-solid", "fill", "parchment", ["crimson"]),
  stroke(".gauge-track", "fill", "raised", ["green-dim"]),
  stroke(".gauge-track", "stroke", "green-dim"),
  stroke(".gauge-fill", "fill", "green"),
  stroke(".gauge-stopped", "fill", "fail"),
  stroke(".scope-body", "fill", "raised", ["green"]),
  stroke(".scope-body", "stroke", "green"),
  stroke(".scope-arm", "stroke", "green"),
  stroke(".lens", "fill", "raised", ["green-hi"]),
  stroke(".lens", "stroke", "green-hi"),
  stroke(".lens-running", "fill", "amber"),
  stroke(".lens-done", "fill", "phosphor"),
  stroke(".lens-failed", "fill", "fail"),
  stroke(".slide-glass", "fill", "raised", ["green-dim"]),
  stroke(".slide-glass", "stroke", "green-dim"),
  stroke(".part-shape", "stroke", "green"),
  stroke(".part-compared", "fill", "pass"),
  stroke(".part-unprobed", "fill", "raised", ["green"]),
  stroke(".part-excluded", "stroke", "amber"),
  stroke(".part-mark", "stroke", "on-accent", ["pass"]),
  stroke(".part-excluded .part-mark", "stroke", "amber"),
  stroke(".hatch-line", "stroke", "amber"),
  { selector: ".part-state, .part-more, .slide-empty, .tick-label, .chart-empty, .chart-note", property: "fill", token: "muted", against: RAISED_SURFACES, min: TEXT_MIN },
  stroke(".graticule", "stroke", "green-dim"),
  stroke(".trace", "stroke", "phosphor"),
  stroke(".trace-glow", "stroke", "green"),
  stroke(".trace-fail", "stroke", "fail"),
  stroke(".tick-pass-mark", "fill", "pass"),
  stroke(".tick-fail-mark", "stroke", "fail"),
  stroke(".table-top", "fill", "raised", ["green-dim"]),
  stroke(".table-top", "stroke", "green-dim"),
  stroke(".stitch-line", "stroke", "muted"),
  stroke(".stitch-stitched .stitch-line", "stroke", "pass"),
  stroke(".stitch-stopped .stitch-line", "stroke", "fail"),
  stroke(".seam-thread", "stroke", "pass"),
  stroke(".arm-line", "stroke", "green-hi"),
  stroke(".arm-needle", "stroke", "green-hi"),
  stroke(".stitch-arm-raised .arm-line", "stroke", "fail"),
  ...textPair(".cert", "parchment", "parchment-ground"),
  stroke(".cert-border", "stroke", "brass", ["parchment-ground"]),
  stroke(".cert-rule-inner .cert-border", "stroke", "brass-dim", ["parchment-ground"]),
  stroke(".cert-ornament", "stroke", "brass", ["parchment-ground"]),
  colorOnly(".cert .cert-title", "parchment", ["parchment-ground"]),
  colorOnly(".cert-status", "parchment-muted", ["parchment-ground"]),
  colorOnly(".cert-label", "parchment-muted", ["parchment-ground"]),
  colorOnly(".cert-value", "parchment", ["parchment-ground"]),
  colorOnly(".cert-value.cert-pending", "parchment-muted", ["parchment-ground"]),
  colorOnly(".cert-value.cert-tone-pass", "pass", ["parchment-ground"]),
  colorOnly(".cert-value.cert-tone-fail", "fail", ["parchment-ground"]),
  colorOnly(".cert-value.cert-tone-inconclusive", "inconclusive", ["parchment-ground"]),
  colorOnly(".cert-value.cert-tone-neutral", "parchment", ["parchment-ground"]),
  colorOnly(".cert-hash", "parchment", ["parchment-ground"]),
  colorOnly(".cert-hash-note", "parchment-muted", ["parchment-ground"]),
  colorOnly(".cert-disclaimer", "parchment-muted", ["parchment-ground"]),
  colorOnly(".cert .btn", "parchment", ["parchment-ground", "raised"]),
  backgroundOnly(".cert .btn:hover", "parchment-ground", ["parchment"]),
  colorOnly(".cert .copy-status", "parchment", ["parchment-ground"]),
  stroke(".seal-pass .seal-wax", "fill", "ink-pass", ["pass"]),
  stroke(".seal-pass .seal-wax", "stroke", "pass", ["parchment-ground", "ink-pass"]),
  stroke(".seal-fail .seal-wax", "fill", "crimson", ["parchment"]),
  stroke(".seal-fail .seal-wax", "stroke", "fail", ["parchment-ground"]),
  stroke(".seal-inconclusive .seal-wax", "fill", "ink-inconclusive", ["parchment", "amber"]),
  stroke(".seal-inconclusive .seal-wax", "stroke", "amber", ["parchment-ground", "ink-inconclusive"]),
  stroke(".seal-neutral .seal-wax", "fill", "parchment-panel", ["parchment"]),
  stroke(".seal-neutral .seal-wax", "stroke", "parchment-muted", ["parchment-ground", "parchment-panel"]),
  stroke(".seal-neutral .seal-ring", "stroke", "parchment-muted", ["parchment-panel"]),
  stroke(".seal-pass .seal-ring, .seal-pass .seal-mark", "stroke", "pass", ["ink-pass"]),
  stroke(".seal-fail .seal-ring", "stroke", "parchment", ["crimson"]),
  stroke(".seal-inconclusive .seal-ring, .seal-inconclusive .seal-mark", "stroke", "amber", ["ink-inconclusive"]),
  stroke(".seal-outline", "stroke", "parchment-muted", ["parchment-ground"]),
  { selector: ".seal-pass .seal-word", property: "fill", token: "pass", against: ["ink-pass"], min: TEXT_MIN },
  {
    selector: ".seal-fail .seal-word, .seal-inconclusive .seal-word, .seal-neutral .seal-word",
    property: "fill",
    token: "parchment",
    against: ["crimson", "ink-inconclusive", "parchment-panel"],
    min: TEXT_MIN,
  },
  { selector: ".seal-draft .seal-word", property: "fill", token: "parchment-muted", against: ["parchment-ground"], min: TEXT_MIN },
  stroke(".jar-lid", "fill", "raised", ["brass"]),
  stroke(".jar-lid", "stroke", "brass"),
  stroke(".jar-glass", "fill", "raised", ["green"]),
  stroke(".jar-glass", "stroke", "green"),
  stroke(".jar-crack", "stroke", "fail"),
  stroke(".jar-glow", "fill", "phosphor"),
  stroke(".jar-warmth", "fill", "amber"),
  { selector: ".jar-verdict", property: "fill", token: "muted", against: RAISED_SURFACES, min: TEXT_MIN },
  colorOnly(".jar-state", "muted", ["panel"]),
  colorOnly(".jar.glow .jar-state", "pass", ["panel"]),
  colorOnly(".jar.cracked .jar-state", "fail", ["panel"]),
  colorOnly(".jar.warming .jar-state", "inconclusive", ["panel"]),
  colorOnly(".table.stacked td::before", "muted", ["panel"]),
  stroke(".gauge-dial", "stroke", "green"),
  stroke(".gauge-needle", "stroke", "green-hi"),
  stroke(".shelf-board", "fill", "green-dim"),
  colorOnly(".revived-note, .revived-install-label", "muted", ["panel"]),
  backgroundOnly(".command-pre", "bg", ["green-hi"]),
  colorOnly(".command-text", "green-hi", ["bg"]),
  colorOnly(".copy-status", "green-hi", ["panel"]),
  colorOnly(".tech-details", "text", ["panel"]),
  colorOnly(".tech-details > summary", "text", ["panel"]),
  backgroundOnly(".tech-pre", "bg", ["text"]),
  colorOnly(".tech-pre", "text", ["bg"]),
  colorOnly(".job-meta", "muted", ["panel"]),
  colorOnly(".job-id", "muted", ["panel"]),
  colorOnly(".example-label", "muted", ["panel"]),
  colorOnly(".btn.chip", "green-hi", ["panel", "raised"]),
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
