/** Analyze Instrument: a brass microscope over a specimen slide that holds one part for each exported function. */
import type { SvgNode } from "../components.js";
import type { StepStatus } from "../../pipeline/events.js";
import type { Anatomy, AnatomyPart } from "../view-models.js";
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
  const reason = part.reason ? `: ${part.reason}` : "";
  return `${name} (${part.state})${reason}`;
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
      textNode(part.state, x + SQUARE + 3, y + 11, "part-state"),
      textNode(shortLabel(partName(part), LABEL_LENGTH), x, y + 25, "part-name"),
    ],
  };
}

function microscope(status: StepStatus): SvgNode {
  const lensState: Record<string, string> = status === "running" ? { "data-active": "true" } : {};
  return {
    tag: "g",
    attrs: { class: "microscope" },
    children: [
      decorative(
        rect(14, 206, 84, 10, "brass-body"),
        rect(50, 40, 12, 166, "brass-body"),
        { tag: "path", attrs: { d: "M62 190 Q104 170 96 120", class: "brass-stroke", fill: "none" } },
        { tag: "path", attrs: { d: "M30 20 L60 20 L68 96 L22 96 Z", class: "brass-body" } },
        rect(38, 96, 14, 10, "brass-body"),
        rect(40, 162, 60, 6, "brass-body"),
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
    `${anatomy.excluded} excluded, ${anatomy.unprobed} unprobed. ${anatomy.coverage}.`;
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
  return instrumentSvg({
    id,
    viewBox: "0 0 360 240",
    title,
    desc,
    className: "instrument instrument-analyze",
    children: [
      hatch,
      microscope(status),
      ...(empty ? emptySlide() : slide(anatomy, hatchId)),
      ...(empty ? [] : [textNode(anatomy.coverage, SLIDE_X, 236, "coverage-text")]),
    ],
  });
}
