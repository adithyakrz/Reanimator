import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { cssViolations } from "../helpers/css-rules.js";

const WEB_DIR = join(__dirname, "..", "..", "src", "web");
const MOTION_MEDIA = "@media (prefers-reduced-motion: no-preference)";

const selector = fc.constantFrom(".panel", ".gauge", ".btn", "a", ".table td", "#main");
const safeDeclaration = fc.constantFrom(
  "margin: 0",
  "padding: 1rem",
  "border-radius: 2px",
  "border-radius: 0.25rem",
  "border-radius: 0",
  "color: var(--text)",
  "outline: none; box-shadow: 0 0 0 3px var(--focus)",
);
const motionDeclaration = fc.constantFrom(
  "animation: spin 1s infinite",
  "transition: opacity 0.2s",
  "animation-name: pulse",
);
const forbiddenDeclaration = fc.constantFrom(
  "background: linear-gradient(red, blue)",
  "background: radial-gradient(circle, red, blue)",
  "backdrop-filter: blur(2px)",
  "border-radius: 5px",
  "border-radius: 50%",
  "border-radius: 1rem",
  "border-top-left-radius: 8px",
  "content: \u{1F56F}",
  "outline: none",
);

const rule = (sel: string, declarations: string[]): string => `${sel} { ${declarations.join("; ")}; }`;

const safeRule = fc.tuple(selector, fc.array(safeDeclaration, { minLength: 1, maxLength: 3 })).map(([s, d]) => rule(s, d));
const motionRule = fc.tuple(selector, fc.array(motionDeclaration, { minLength: 1, maxLength: 2 })).map(([s, d]) => rule(s, d));
const forbiddenRule = fc.tuple(selector, forbiddenDeclaration).map(([s, d]) => rule(s, [d]));

const sheet = (outside: string[], inside: string[]): string =>
  `${outside.join("\n")}\n${MOTION_MEDIA} {\n${inside.join("\n")}\n}\n`;

const safeRules = fc.array(safeRule, { maxLength: 5 });
const motionRules = fc.array(motionRule, { maxLength: 4 });

describe("stylesheet style and motion rules", () => {
  // Feature: reanimator, Property 56: Motion and style rules hold for every stylesheet
  // **Validates: Requirements 15.10, 15.11, 15.41, 15.43**
  it("accepts sheets whose motion rules sit inside the single reduced-motion block", () => {
    fc.assert(
      fc.property(safeRules, motionRules, (outside, inside) => {
        expect(cssViolations(sheet(outside, inside))).toEqual([]);
      }),
      { numRuns: 100 },
    );
  });

  // Feature: reanimator, Property 56: Motion and style rules hold for every stylesheet
  // **Validates: Requirements 15.10, 15.11, 15.41, 15.43**
  it("flags motion rules placed outside the block", () => {
    fc.assert(
      fc.property(safeRules, motionRule, motionRules, (outside, stray, inside) => {
        expect(cssViolations(sheet([...outside, stray], inside))).not.toEqual([]);
      }),
      { numRuns: 100 },
    );
  });

  // Feature: reanimator, Property 56: Motion and style rules hold for every stylesheet
  // **Validates: Requirements 15.10, 15.11, 15.41, 15.43**
  it("flags forbidden declarations inside or outside the block", () => {
    fc.assert(
      fc.property(safeRules, motionRules, forbiddenRule, fc.boolean(), (outside, inside, bad, insideBlock) => {
        const css = insideBlock ? sheet(outside, [...inside, bad]) : sheet([...outside, bad], inside);
        expect(cssViolations(css)).not.toEqual([]);
      }),
      { numRuns: 100 },
    );
  });

  // Feature: reanimator, Property 56: Motion and style rules hold for every stylesheet
  // **Validates: Requirements 15.10, 15.11, 15.41, 15.43**
  it("flags a second reduced-motion block", () => {
    fc.assert(
      fc.property(safeRules, motionRules, (outside, inside) => {
        expect(cssViolations(`${sheet(outside, inside)}${sheet([], inside)}`)).toContain("more than one reduced-motion block");
      }),
      { numRuns: 100 },
    );
  });

  it("finds no violation in the shipped styles.css and index.html", () => {
    for (const file of ["styles.css", "index.html"]) {
      expect(cssViolations(readFileSync(join(WEB_DIR, file), "utf8")), file).toEqual([]);
    }
  });
});
