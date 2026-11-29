/** Analyze Instrument: a brass microscope over a specimen slide that holds one part for each exported function. */
import type { SvgNode } from "../components.js";
import type { StepStatus } from "../../pipeline/events.js";
import { plainTerms, type Anatomy, type AnatomyPart } from "../view-models.js";
import { hatchPattern, path } from "./ornaments.js";
import { decorative, instrumentSvg, line, rect, shortLabel, textNode } from "./shared.js";

export const MAX_VISIBLE_PARTS = 24;
const LABEL_LENGTH = 14;
const COLUMNS = 4;
const SLIDE_X = 118;
const SLIDE_Y = 10;
const CELL_WIDTH = 56;
const CELL_HEIGHT = 32;
const SQUARE = 14;
const UNNAMED = "unnamed";
const PART_LABEL: Record<AnatomyPart["state"], string> = { compared: "compared", excluded: "excluded", unprobed: "not run" };

export interface AnalyzeOptions {
  id: string;
  anatomy: Anatomy;
  status: StepStatus;
}

const LENS_CLASS: Record<StepStatus, string> = {
  pending: "lens lens-idle",
  running: "lens lens-running",
  succeeded: "lens lens-done",
  failed: "lens lens-failed",
};

function partName(part: AnatomyPart): string {
  return part.name === "" ? UNNAMED : part.name;
}

function partTitle(part: AnatomyPart): string {
  const name = part.name === "" ? "unnamed function" : part.name;
  const reason = part.reason ? `: ${plainTerms(part.reason)}` : "";
  return `${name} (${PART_LABEL[part.state]})${reason}`;
}

function marker(part: AnatomyPart, x: number, y: number, hatchId: string): SvgNode[] {
  if (part.state === "compared") {
    return [
      rect(x, y, SQUARE, SQUARE, "part-shape part-compared"),
      { tag: "path", attrs: { d: `M${x + 3} ${y + 7} L${x + 6} ${y + 10} L${x + 11} ${y + 4}`, class: "part-mark" } },
    ];
  }
  if (part.state === "excluded") {
    return [
      rect(x, y, SQUARE, SQUARE, "part-shape part-excluded", { fill: `url(#${hatchId})` }),
      line(x + 1, y + SQUARE - 1, x + SQUARE - 1, y + 1, "part-mark"),
    ];
  }
  return [rect(x, y, SQUARE, SQUARE, "part-shape part-unprobed")];
}

function partNode(part: AnatomyPart, index: number, hatchId: string): SvgNode {
  const x = SLIDE_X + 6 + (index % COLUMNS) * CELL_WIDTH;
  const y = SLIDE_Y + 8 + Math.floor(index / COLUMNS) * CELL_HEIGHT;
  return {
    tag: "g",
    attrs: { class: `part part-${part.state}`, "data-state": part.state },
    children: [
      { tag: "title", text: partTitle(part) },
      ...marker(part, x, y, hatchId),
      textNode(PART_LABEL[part.state], x + SQUARE + 3, y + 11, "part-state"),
      textNode(shortLabel(partName(part), LABEL_LENGTH), x, y + 25, "part-name"),
    ],
  };
}

function microscope(status: StepStatus, hatchId: string): SvgNode {
  const lensState: Record<string, string> = status === "running" ? { "data-active": "true" } : {};
  return {
    tag: "g",
    attrs: { class: "microscope" },
    children: [
      decorative(
        path("M8 216 H104 V206 H14 Z M20 206 L24 196 H88 L92 206", "scope-body"),
        rect(14, 206, 90, 10, "eng-hatched", { fill: `url(#${hatchId})` }),
        path("M50 196 V40 M62 196 V40", "eng"),
        path("M62 190 Q108 172 98 118 Q94 100 76 96", "scope-arm"),
        path("M66 184 Q104 168 94 120", "eng-dim"),
        path("M30 18 L60 18 L68 96 L22 96 Z", "scope-body"),
        path("M33 24 L26 92 M45 20 V94 M57 24 L64 92", "eng-dim"),
        path("M26 44 H64 M24 70 H66", "eng"),
        path("M28 12 H62 V18 H28 Z M34 6 H56 V12 H34 Z", "eng"),
        path("M38 96 H52 V108 H38 Z M40 108 L43 120 H47 L50 108", "eng"),
        path("M40 162 H100 V168 H40 Z M44 168 V176 M96 168 V176", "eng"),
        path("M30 54 H18 V66 H30 M60 54 H72 V66 H60", "eng"),
      ),
      {
        tag: "circle",
        attrs: { cx: 45, cy: 124, r: 12, class: LENS_CLASS[status], "data-state": status, ...lensState },
      },
    ],
  };
}
function slide(anatomy: Anatomy, hatchId: string): SvgNode[] {
  const visible = anatomy.parts.slice(0, MAX_VISIBLE_PARTS);
  const hidden = anatomy.parts.length - visible.length;
  const rows = Math.max(1, Math.ceil(Math.max(visible.length, 1) / COLUMNS));
  const nodes: SvgNode[] = [
    rect(SLIDE_X, SLIDE_Y, COLUMNS * CELL_WIDTH + 12, rows * CELL_HEIGHT + 16, "slide-glass", { rx: 3 }),
    ...visible.map((part, index) => partNode(part, index, hatchId)),
  ];
  if (hidden > 0) {
    nodes.push(
      textNode(`+${hidden} more`, SLIDE_X + 6, SLIDE_Y + rows * CELL_HEIGHT + 30, "part-more"),
    );
  }
  return nodes;
}

function emptySlide(): SvgNode[] {
  return [
    rect(SLIDE_X, SLIDE_Y, COLUMNS * CELL_WIDTH + 12, 120, "slide-glass", { rx: 3 }),
    textNode("No specimen yet", SLIDE_X + 8, SLIDE_Y + 64, "slide-empty"),
  ];
}

function describe(anatomy: Anatomy, status: StepStatus): string {
  const hidden = Math.max(0, anatomy.parts.length - MAX_VISIBLE_PARTS);
  const counts =
    `${anatomy.total} functions: ${anatomy.compared} compared, ` +
    `${anatomy.excluded} excluded, ${anatomy.unprobed} not run. ${anatomy.coverage}.`;
  const more = hidden > 0 ? ` ${hidden} more parts are not drawn.` : "";
  return `${counts}${more} Analyze step: ${status}.`;
}

export function analyzeInstrument(opts: AnalyzeOptions): SvgNode {
  const { anatomy, status, id } = opts;
  const empty = anatomy.parts.length === 0 && anatomy.total === 0;
  const hatchId = `${id}-hatch`;
  const title = empty ? "Analyze: no specimen yet" : `Analyze: ${anatomy.total} functions`;
  const desc = empty ? `No specimen yet. Analyze step: ${status}.` : describe(anatomy, status);
  const hatch: SvgNode = {
    tag: "defs",
    children: [
      {
        tag: "pattern",
        attrs: { id: hatchId, width: 4, height: 4, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" },
        children: [line(0, 0, 0, 4, "hatch-line")],
      },
    ],
  };
  const ground: SvgNode = {
    tag: "defs",
    children: [hatchPattern(`${id}-ground`, 3)],
  };
  return instrumentSvg({
    id,
    viewBox: "0 0 360 240",
    title,
    desc,
    className: "instrument instrument-analyze",
    children: [
      hatch,
      ground,
      microscope(status, `${id}-ground`),
      ...(empty ? emptySlide() : slide(anatomy, hatchId)),
      ...(empty ? [] : [textNode(anatomy.coverage, SLIDE_X, 236, "coverage-text")]),
    ],
  });
}

