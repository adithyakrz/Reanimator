import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { apparatusInstrument } from "../../src/web/svg/apparatus.js";
import { initialProgress, type ApparatusState } from "../../src/web/view-models.js";

const MEDIA = "@media (prefers-reduced-motion: no-preference)";
const MOTION = /(?:^|[\s;{])(?:animation(?:-[a-z-]+)?|transition(?:-[a-z-]+)?|scroll-behavior)\s*:|@keyframes/;

const source = readFileSync(join(__dirname, "..", "..", "src", "web", "styles.css"), "utf8");
const css = source.replace(/\/\*[\s\S]*?\*\//g, "");

function splitBlock(): { inside: string; outside: string } {
  const start = css.indexOf(MEDIA);
  const open = css.indexOf("{", start);
  let depth = 0;
  let end = css.length - 1;
  for (let i = open; i < css.length; i++) {
    if (css[i] === "{") depth++;
    if (css[i] === "}" && --depth === 0) {
      end = i;
      break;
    }
  }
  return { inside: css.slice(open + 1, end), outside: css.slice(0, start) + css.slice(end + 1) };
}

describe("reduced-motion block in styles.css", () => {
  const { inside, outside } = splitBlock();

  it("is the only reduced-motion block", () => {
    expect(css.split(MEDIA)).toHaveLength(2);
  });

  it("holds every animation, transition, keyframes, and scroll-behavior declaration", () => {
    expect(outside).not.toMatch(MOTION);
    expect(inside).toMatch(MOTION);
  });

  it.each([
    ["needle", /\.gauge-needle\s*\{[^}]*transition:\s*transform/],
    ["arc", /svg\[data-arcs="on"\] \.arc\s*\{[^}]*animation:\s*arc-run/],
    ["running stage tube pulse", /\.stage-tube-running \.tube-fill\s*\{[^}]*animation:\s*tube-pulse/],
    ["connector", /\.connector\s*\{[^}]*transition:\s*opacity/],
    ["Alive lamp", /\.station\[data-lamp\]\s*\{[^}]*transition:/],
    ["warming", /\[aria-busy="true"\] \.tube\s*\{[^}]*animation:\s*tube-warm/],
    ["active stage card", /\.stage-card\[data-state="active"\]\s*\{[^}]*animation:\s*stage-charge/],
    ["active gravestone glow", /\.grave-running \.grave-glow\s*\{[^}]*animation:\s*grave-glow/],
  ])("contains the %s rule", (_name, pattern) => {
    expect(inside).toMatch(pattern);
  });

  it("defines no rotate keyframe", () => {
    const keyframes = [...css.matchAll(/@keyframes\s+[\w-]+\s*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g)];
    expect(keyframes.length).toBeGreaterThan(0);
    for (const frame of keyframes) expect(frame[0]).not.toMatch(/rotate/);
  });
});

describe("data-arcs attribute", () => {
  const states: ApparatusState[] = ["dormant", "charging", "discharging", "alive", "failed", "inconclusive"];

  it("is on exactly for charging and discharging", () => {
    const on = states.filter(
      (state) => apparatusInstrument({ id: "x", state, progress: initialProgress() }).attrs?.["data-arcs"] === "on",
    );
    expect(on).toEqual(["charging", "discharging"]);
  });
});
