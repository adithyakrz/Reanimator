/** State figures: the empty laboratory table, the warming machine, and the failed experiment. All are static. */
import type { SvgNode } from "../components.js";
import { path, skull } from "./ornaments.js";
import { decorative, instrumentSvg, line, rect } from "./shared.js";

export interface StateFigureOptions {
  id: string;
  message: string;
}

const VIEW_BOX = "0 0 240 140";
const TUBE_XS = [70, 110, 150];

function figure(opts: StateFigureOptions, title: string, kind: string, children: SvgNode[]): SvgNode {
  return instrumentSvg({
    id: opts.id,
    viewBox: VIEW_BOX,
    title,
    desc: opts.message,
    className: `instrument state-figure state-${kind}`,
    children: [decorative(...children)],
  });
}

function tableTop(): SvgNode[] {
  return [
    rect(20, 100, 200, 10, "state-table"),
    line(36, 110, 36, 130, "state-leg"),
    line(204, 110, 204, 130, "state-leg"),
    path("M24 104 H216 M30 118 H210 M28 130 H44 M196 130 H212", "eng-dim"),
    path("M60 94 C70 88 80 88 90 94 M150 94 C160 86 176 86 186 94", "eng-dim"),
  ];
}

export function emptyTable(opts: StateFigureOptions): SvgNode {
  return figure(opts, "Empty laboratory table", "empty", [
    ...tableTop(),
    path("M104 96 C104 70 136 70 136 96 M110 96 V60 M130 96 V60 M110 60 H130", "eng-dim"),
    path("M70 40 h.1 M170 30 h.1 M190 52 h.1 M52 60 h.1", "orn-dot"),
  ]);
}

function tube(x: number): SvgNode {
  return {
    tag: "g",
    attrs: { class: "state-tube tube", transform: `translate(${x} 0)` },
    children: [
      rect(-8, 34, 16, 50, "state-tube-glass", { rx: 3 }),
      rect(-5, 48, 10, 34, "state-tube-glow"),
    ],
  };
}

export function warmingMachine(opts: StateFigureOptions): SvgNode {
  return figure(opts, "Machine warming up", "warming", [
    rect(40, 80, 160, 20, "state-machine"),
    ...TUBE_XS.map(tube),
    path("M40 80 V100 M200 80 V100 M50 90 H190", "eng-dim"),
    ...tableTop(),
  ]);
}

/** An intact, stoppered flask on the table: the run stopped because the package already had what the patch adds. */
export function settledExperiment(opts: StateFigureOptions): SvgNode {
  return figure(opts, "Experiment not needed", "settled", [
    rect(113, 24, 14, 8, "state-cork"),
    rect(112, 32, 16, 12, "state-flask-neck"),
    {
      tag: "path",
      attrs: { class: "state-flask", d: "M112 44 L88 90 L88 98 L152 98 L152 90 L128 44 Z" },
    },
    path("M96 82 H144", "state-level"),
    ...tableTop(),
    path("M60 90 H84 M64 94 H80", "eng-dim"),
  ]);
}

export function failedExperiment(opts: StateFigureOptions): SvgNode {
  return figure(opts, "Failed experiment", "failed", [
    rect(112, 30, 16, 14, "state-flask-neck"),
    {
      tag: "path",
      attrs: { class: "state-flask", d: "M112 44 L88 90 L88 98 L152 98 L152 90 L128 44 Z" },
    },
    {
      tag: "path",
      attrs: { class: "state-crack", fill: "none", d: "M120 44 L114 62 L126 74 L116 88 L124 98" },
    },
    ...tableTop(),
    skull(172, 70, 1.2, "state-skull"),
    path("M60 90 H84 M64 94 H80", "eng"),
  ]);
}


