/** State figures: the empty laboratory table, the warming machine, and the failed experiment. All are static. */
import type { SvgNode } from "../components.js";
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
  ];
}

export function emptyTable(opts: StateFigureOptions): SvgNode {
  return figure(opts, "Empty laboratory table", "empty", tableTop());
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
    ...tableTop(),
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
  ]);
}
