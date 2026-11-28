/** Style rule checker shared by the stylesheet and markup tests. */

const MOTION_MEDIA = "@media (prefers-reduced-motion: no-preference)";
const MAX_RADIUS_PX = 4;
const MOTION_PROPERTY = /(?:^|[\s;{])(?:animation(?:-[a-z-]+)?|transition(?:-[a-z-]+)?)\s*:|@keyframes/;
const EMOJI = /\p{Extended_Pictographic}|\p{Regional_Indicator}/u;
const EMOJI_ESCAPE = /\\0*(1f[0-9a-f]{3}|2[67][0-9a-f]{2}|23[0-9a-f]{2}|2b[0-9a-f]{2})\b/i;

interface Split {
  outside: string;
  blocks: string[];
}

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "");
}

function matchingBrace(source: string, open: number): number {
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === "{") depth++;
    if (source[i] === "}" && --depth === 0) return i;
  }
  return source.length - 1;
}

function splitMotionBlocks(css: string): Split {
  let outside = "";
  const blocks: string[] = [];
  let cursor = 0;
  for (let start = css.indexOf(MOTION_MEDIA); start !== -1; start = css.indexOf(MOTION_MEDIA, cursor)) {
    const open = css.indexOf("{", start);
    if (open === -1) break;
    const end = matchingBrace(css, open);
    outside += css.slice(cursor, start);
    blocks.push(css.slice(open + 1, end));
    cursor = end + 1;
  }
  return { outside: outside + css.slice(cursor), blocks };
}

function customProperties(css: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const m of css.matchAll(/(--[\w-]+)\s*:\s*([^;}]+)/g)) map.set(m[1], m[2].trim());
  return map;
}

function radiusTokenExceeds(token: string, vars: Map<string, string>, depth = 0): boolean {
  const variable = /^var\(\s*(--[\w-]+)\s*\)$/.exec(token);
  if (variable !== null) {
    const value = vars.get(variable[1]);
    return value === undefined || depth > 5 ? true : radiusValueExceeds(value, vars, depth + 1);
  }
  const length = /^(\d*\.?\d+)([a-z%]*)$/.exec(token);
  if (length === null) return true;
  const amount = Number(length[1]);
  if (amount === 0) return false;
  switch (length[2]) {
    case "px":
      return amount > MAX_RADIUS_PX;
    case "rem":
    case "em":
      return amount * 16 > MAX_RADIUS_PX;
    default:
      return true;
  }
}

function radiusValueExceeds(value: string, vars: Map<string, string>, depth = 0): boolean {
  return value
    .replace(/!important/g, "")
    .split(/[\s/]+/)
    .filter((token) => token !== "")
    .some((token) => radiusTokenExceeds(token, vars, depth));
}

function oversizedRadii(css: string): string[] {
  const vars = customProperties(css);
  const found: string[] = [];
  for (const m of css.matchAll(/border(?:-[a-z]+)*-radius\s*:\s*([^;}]+)/g)) {
    if (radiusValueExceeds(m[1], vars)) found.push(m[0].trim());
  }
  return found;
}

function outlinesWithoutReplacement(css: string): string[] {
  const found: string[] = [];
  for (const m of css.matchAll(/\{([^{}]*)\}/g)) {
    const body = m[1];
    const removed = /outline(?:-style)?\s*:\s*(?:none|0)\b/.exec(body);
    if (removed === null) continue;
    const replaced = /box-shadow\s*:\s*(?!none)[^;]+|border(?:-[a-z]+)?\s*:\s*(?!none|0)[^;]+|text-decoration\s*:\s*(?!none)[^;]+/.test(body);
    if (!replaced) found.push(removed[0]);
  }
  return found;
}

export function cssViolations(source: string): string[] {
  const css = stripComments(source);
  const { outside, blocks } = splitMotionBlocks(css);
  const violations: string[] = [];
  if (blocks.length > 1) violations.push("more than one reduced-motion block");
  if (MOTION_PROPERTY.test(outside)) violations.push("motion declaration outside the reduced-motion block");
  if (/gradient\s*\(/i.test(css)) violations.push("gradient");
  if (/backdrop-filter\s*:/i.test(css)) violations.push("backdrop-filter");
  for (const radius of oversizedRadii(css)) violations.push(`border-radius above ${MAX_RADIUS_PX}px: ${radius}`);
  if (EMOJI.test(css) || EMOJI_ESCAPE.test(css)) violations.push("emoji");
  for (const outline of outlinesWithoutReplacement(css)) violations.push(`outline removed without replacement: ${outline}`);
  return violations;
}
