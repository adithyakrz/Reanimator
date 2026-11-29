/** Patch Instrument: a surgical table with a seam of 12 stitch marks and a progress gauge. */
import type { SvgNode } from "../components.js";
import type { StepState } from "../view-models.js";
import { patchProgress } from "../view-models.js";
import { hatchPattern, path } from "./ornaments.js";
import { decorative, instrumentSvg, line, rect, textNode } from "./shared.js";

export const SEAM_MARKS = 12;
const SEAM_X = 40;
const SEAM_Y = 80;
const MARK_SPACING = 24;
const GAUGE_X = 40;
const GAUGE_Y = 150;
const GAUGE_WIDTH = 280;

export interface PatchOptions {
  id: string;
  step: StepState;
}

export function stitchedCount(fraction: number): number {
  return Math.round(fraction * SEAM_MARKS);
}

function stitchMark(index: number, stitched: boolean, openEnd: boolean): SvgNode {
  const x = SEAM_X + index * MARK_SPACING;
  const state = stitched ? "stitched" : "open";
  const className = `stitch stitch-${state}${openEnd ? " stitch-stopped" : ""}`;
  return {
    tag: "g",
    attrs: { class: className, "data-state": state },
    children: [line(x, SEAM_Y - 8, x + 8, SEAM_Y + 8, "stitch-line")],
  };
}

function seam(stitched: number): SvgNode[] {
  const closedTo = SEAM_X + Math.max(stitched, 0) * MARK_SPACING;
  return [
    path(`M${SEAM_X - 8} ${SEAM_Y} C${SEAM_X + 80} ${SEAM_Y - 6} ${SEAM_X + 200} ${SEAM_Y + 6} ${SEAM_X + 12 * MARK_SPACING} ${SEAM_Y}`, "eng-dim"),
    ...(stitched > 0 ? [path(`M${SEAM_X - 8} ${SEAM_Y} L${closedTo} ${SEAM_Y}`, "seam-thread")] : []),
  ];
}
function tableArt(hatchId: string): SvgNode[] {
  return [
    path("M20 94 H340 V112 H20 Z", "eng"),
    rect(20, 94, 320, 18, "eng-hatched", { fill: `url(#${hatchId})` }),
    path("M36 112 V144 M324 112 V144 M30 144 H48 M312 144 H330 M60 112 L52 130 M300 112 L308 130", "eng"),
    path("M60 56 C100 44 140 60 180 52 C220 44 260 60 300 54", "eng-dim"),
  ];
}
function arm(status: StepState["status"], stitched: number): SvgNode {
  const x = SEAM_X + Math.min(stitched, SEAM_MARKS - 1) * MARK_SPACING + 4;
  const raised = status === "failed";
  const y2 = raised ? SEAM_Y - 40 : SEAM_Y - 10;
  const active: Record<string, string> = status === "running" ? { "data-active": "true" } : {};
  return {
    tag: "g",
    attrs: { class: `stitch-arm${raised ? " stitch-arm-raised" : ""}`, "data-state": status, ...active },
    children: [line(x, 20, x, y2, "arm-line"), path(`M${x - 5} 20 H${x + 5} M${x} ${y2} l-3 -9 h6 Z`, "arm-needle")],
  };
}

export function patchInstrument(opts: PatchOptions): SvgNode {
  const { fraction, stopped, label } = patchProgress(opts.step);
  const stitched = stitchedCount(fraction);
  const status = opts.step.status;
  const marks = Array.from({ length: SEAM_MARKS }, (_, i) => stitchMark(i, i < stitched, stopped && i === stitched));
  const desc =
    `Patch step: ${status}. ${label}. ${stitched} of ${SEAM_MARKS} stitches closed, ` +
    `progress ${fraction}${stopped ? ", stopped" : ""}.`;
  return instrumentSvg({
    id: opts.id,
    viewBox: "0 0 360 200",
    title: `Patch: ${label}`,
    desc,
    className: "instrument instrument-patch",
    children: [
      { tag: "defs", children: [hatchPattern(`${opts.id}-hatch`)] },
      decorative(rect(20, SEAM_Y + 14, 320, 18, "table-top"), ...tableArt(`${opts.id}-hatch`), ...seam(stitched)),
      ...marks,
      arm(status, stitched),
      rect(GAUGE_X, GAUGE_Y, GAUGE_WIDTH, 10, "gauge-track"),
      rect(GAUGE_X, GAUGE_Y, GAUGE_WIDTH * fraction, 10, `gauge-fill${stopped ? " gauge-stopped" : ""}`),
      textNode(`Patch: ${label}`, GAUGE_X, GAUGE_Y + 28, "gauge-label"),
    ],
  });
}


