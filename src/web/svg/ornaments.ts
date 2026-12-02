/** Engraved ornaments shared by the frames, gravestones and instruments. Pure SvgNode builders. */
import type { SvgNode } from "../components.js";
import type { StepName } from "../../report/report.js";

/** `settled`: the step stopped because nothing was missing; an intact stone with no crack or skull. */
export type GraveState = "dormant" | "running" | "failed" | "succeeded" | "settled";

export function path(d: string, className: string, extra: Record<string, string | number> = {}): SvgNode {
  return { tag: "path", attrs: { d, class: className, ...extra } };
}

export function group(className: string, children: SvgNode[], extra: Record<string, string | number> = {}): SvgNode {
  return { tag: "g", attrs: { class: className, ...extra }, children };
}

export function hatchPattern(id: string, spacing = 4): SvgNode {
  return {
    tag: "pattern",
    attrs: { id, width: spacing, height: spacing, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" },
    children: [path(`M0 0 V${spacing}`, "eng-hatch")],
  };
}

export function ring(cx: number, cy: number, rx: number, ry: number, className: string): SvgNode {
  const d = `M${cx - rx} ${cy} a${rx} ${ry} 0 1 0 ${rx * 2} 0 a${rx} ${ry} 0 1 0 ${-rx * 2} 0`;
  return path(d, className);
}

export function arcPath(cx: number, cy: number, radius: number, fromDeg: number, toDeg: number): string {
  const point = (deg: number): string => {
    const rad = (deg * Math.PI) / 180;
    return `${(cx + radius * Math.sin(rad)).toFixed(2)} ${(cy - radius * Math.cos(rad)).toFixed(2)}`;
  };
  return `M${point(fromDeg)} A${radius} ${radius} 0 ${toDeg - fromDeg > 180 ? 1 : 0} 1 ${point(toDeg)}`;
}

export function tickPath(cx: number, cy: number, inner: number, outer: number, degrees: number[]): string {
  return degrees
    .map((deg) => {
      const rad = (deg * Math.PI) / 180;
      const s = Math.sin(rad);
      const c = Math.cos(rad);
      return `M${(cx + inner * s).toFixed(2)} ${(cy - inner * c).toFixed(2)} L${(cx + outer * s).toFixed(2)} ${(cy - outer * c).toFixed(2)}`;
    })
    .join(" ");
}

export function skull(x: number, y: number, scale: number, className: string): SvgNode {
  return {
    tag: "g",
    attrs: { class: `skull ${className}`, transform: `translate(${x} ${y}) scale(${scale})` },
    children: [
      path("M12 1 C5 1 1 6 1 12 C1 16 3 19 5 20.5 V25 H19 V20.5 C21 19 23 16 23 12 C23 6 19 1 12 1 Z", "eng"),
      path("M5 11 a3 3.6 0 1 0 6 0 a3 3.6 0 1 0 -6 0 M13 11 a3 3.6 0 1 0 6 0 a3 3.6 0 1 0 -6 0", "eng-solid"),
      path("M12 15 L10.2 19 H13.8 Z", "eng-solid"),
      path("M8 25 V21 M12 25 V21 M16 25 V21 M4 7 C6 4 8 3 10 2.6", "eng"),
    ],
  };
}

const GLYPHS: Record<StepName, string> = {
  analyze: "M30 52 a10 10 0 1 0 20 0 a10 10 0 1 0 -20 0 M47 60 L56 70 M34 52 a6 6 0 0 1 6 -6",
  test: "M24 58 H32 L36 46 L42 70 L47 52 L50 58 H56",
  patch: "M26 46 L34 54 M34 46 L26 54 M38 54 L46 62 M46 54 L38 62 M50 66 L58 74 M58 66 L50 74",
  prove: "M40 44 L43.5 52 L52 52 L45 57.5 L47.5 66 L40 61 L32.5 66 L35 57.5 L28 52 L36.5 52 Z",
};

export function graveGlyph(step: StepName): string {
  return GLYPHS[step];
}

const STONE = "M10 92 V40 C10 12 70 12 70 40 V92 Z";
const STONE_INNER = "M16 86 V41 C16 20 64 20 64 41 V86";
const CRACK = "M40 18 L35 32 L44 42 L34 56 L42 68 L36 80";
const STATE_MARK: Record<GraveState, string> = {
  dormant: "M32 80 H48",
  running: "M30 80 H50 M34 84 H46",
  failed: "",
  succeeded: "M33 80 L38 85 L48 75",
  settled: "M30 78 H50 M30 84 H50",
};

/** A gravestone for one pipeline step. Its state drives the stone, glow, crack and mark. */
export function gravestone(step: StepName, state: GraveState): SvgNode {
  const children: SvgNode[] = [];
  if (state === "running" || state === "succeeded") children.push(path("M4 96 C4 30 20 4 40 4 C60 4 76 30 76 96 Z", "grave-glow"));
  children.push(
    path(STONE, "grave-stone"),
    path(STONE_INNER, "grave-inner"),
    path("M6 92 H74 M2 96 H78 M12 96 l-3 5 M24 96 l-3 5 M36 96 l-3 5 M48 96 l-3 5 M60 96 l-3 5 M72 96 l-3 5", "grave-ground"),
    path(graveGlyph(step), "grave-glyph"),
  );
  if (state === "failed") children.push(path(CRACK, "grave-crack"), skull(28, 66, 0.55, "grave-skull"));
  else children.push(path(STATE_MARK[state], "grave-mark"));
  return {
    tag: "svg",
    attrs: {
      viewBox: "0 0 80 104",
      width: 56,
      height: 73,
      class: `gravestone grave-${state}`,
      "data-state": state,
      "aria-hidden": "true",
      focusable: "false",
    },
    children,
  };
}

const CORNER_ART = [
  path("M2 42 V14 C2 7 7 2 14 2 H42", "orn-line"),
  path("M7 42 V16 C7 11 11 7 16 7 H42", "orn-line orn-thin"),
  path("M13 7 L19 13 L13 19 L7 13 Z", "orn-fill"),
  path("M19 13 C26 13 28 8 36 8 M13 19 C13 26 8 28 8 36", "orn-line orn-thin"),
  path("M37 8 h.1 M8 37 h.1", "orn-dot"),
  path("M14 24 H24 M14 28 H21 M14 32 H18", "orn-dots"),
];

export function cornerOrnament(position: "tl" | "tr" | "bl" | "br"): SvgNode {
  return {
    tag: "svg",
    attrs: { viewBox: "0 0 44 44", width: 44, height: 44, class: `corner corner-${position}`, focusable: "false" },
    children: CORNER_ART.map((node) => ({ ...node, attrs: { ...node.attrs } })),
  };
}

export function fleuron(): SvgNode {
  return {
    tag: "svg",
    attrs: { viewBox: "0 0 64 14", width: 64, height: 14, class: "fleuron", focusable: "false" },
    children: [
      path("M32 1 L38 7 L32 13 L26 7 Z", "orn-fill"),
      path("M24 7 H12 M40 7 H52 M10 7 l3 -3 l3 3 l-3 3 Z M48 7 l3 -3 l3 3 l-3 3 Z", "orn-line orn-thin"),
    ],
  };
}

export function ledgerBook(): SvgNode {
  return {
    tag: "svg",
    attrs: { viewBox: "0 0 120 72", width: 120, height: 72, class: "ledger-book", "aria-hidden": "true", focusable: "false" },
    children: [
      path("M60 14 C44 6 24 6 8 12 V62 C24 56 44 56 60 64 C76 56 96 56 112 62 V12 C96 6 76 6 60 14 Z M60 14 V64", "eng"),
      path("M14 18 C28 14 44 15 56 20 M14 26 C28 22 44 23 56 28 M14 34 C28 30 44 31 56 36 M14 42 C28 38 44 39 56 44", "eng-dim"),
      path("M66 20 C78 15 94 14 106 18 M66 28 C78 23 94 22 106 26 M66 36 H100", "eng-dim"),
      path("M88 6 C98 -2 110 -2 116 4 C108 4 100 10 92 24 Z M92 24 L88 36", "eng"),
    ],
  };
}
