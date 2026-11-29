/** Specimen_Shelf: one jar for each job with its text label and link, and the totals gauges at the shelf ends. */
import type { SvgNode } from "../components.js";
import type { Jar, LedgerTotals } from "../view-models.js";
import { gaugeAngle, gaugeMax } from "../view-models.js";
import { decorative, instrumentSvg, line, rect, shortLabel, textNode } from "./shared.js";

export interface ShelfOptions {
  id: string;
  jars: Jar[];
  hidden: number;
  totals: LedgerTotals;
}

const JARS_PER_ROW = 6;
const CELL_WIDTH = 120;
const CELL_HEIGHT = 150;
const GAUGE_ROW_HEIGHT = 90;
const LABEL_MAX = 16;
const CRACK_PATH = "M0 -34 L-6 -20 L4 -10 L-4 2 L3 14";

function jarShape(): SvgNode[] {
  return [
    rect(-12, -46, 24, 8, "jar-lid"),
    { tag: "path", attrs: { class: "jar-glass", d: "M-10 -38 L-10 -30 Q-26 -22 -26 -2 L-26 28 Q-26 36 -18 36 L18 36 Q26 36 26 28 L26 -2 Q26 -22 10 -30 L10 -38 Z" } },
  ];
}

function jarDecoration(jar: Jar): SvgNode[] {
  if (jar.state === "cracked") return [{ tag: "path", attrs: { class: "jar-crack", d: CRACK_PATH, fill: "none" } }];
  if (jar.state === "glow") return [{ tag: "ellipse", attrs: { class: "jar-glow", cx: 0, cy: 8, rx: 16, ry: 20 } }];
  if (jar.state === "warming") return [{ tag: "ellipse", attrs: { class: "jar-warmth", cx: 0, cy: 14, rx: 14, ry: 14 } }];
  return [];
}

function jarLink(jar: Jar, column: number, row: number): SvgNode {
  const x = column * CELL_WIDTH + CELL_WIDTH / 2;
  const y = GAUGE_ROW_HEIGHT + row * CELL_HEIGHT + 60;
  const active: Record<string, string> = jar.state === "warming" ? { "data-active": "true" } : {};
  return {
    tag: "a",
    attrs: { href: jar.href, class: "jar-link", "aria-label": `${jar.label}, ${jar.verdictText}` },
    children: [
      {
        tag: "g",
        attrs: { class: `jar jar-${jar.state}`, "data-state": jar.state, transform: `translate(${x} ${y})`, ...active },
        children: [
          { tag: "title", text: `${jar.label}, ${jar.verdictText}` },
          decorative(...jarShape(), ...jarDecoration(jar)),
          textNode(shortLabel(jar.label, LABEL_MAX), 0, 56, "jar-label", { "text-anchor": "middle" }),
          textNode(jar.verdictText, 0, 74, "jar-verdict", { "text-anchor": "middle" }),
        ],
      },
    ],
  };
}

function needle(angle: number): SvgNode {
  const base = line(0, 0, 0, -22, "gauge-needle");
  return { ...base, attrs: { ...base.attrs, transform: `rotate(${angle})`, style: `--angle: ${angle}deg` } };
}

function dial(label: string, value: number, x: number): SvgNode {
  const max = gaugeMax(value);
  return {
    tag: "g",
    attrs: { class: "shelf-gauge", transform: `translate(${x} 40)` },
    children: [
      decorative(
        { tag: "circle", attrs: { class: "gauge-dial", cx: 0, cy: 0, r: 26, fill: "none" } },
        needle(gaugeAngle(value, max)),
      ),
      textNode(`${label}: ${value}`, 0, 46, "gauge-text", { "text-anchor": "middle" }),
    ],
  };
}

function gaugeRow(totals: LedgerTotals, width: number): SvgNode[] {
  return [
    dial("Passes", totals.passes, 60),
    dial("Jobs", totals.jobs, width / 2),
    dial("Failures", totals.failures, width - 60),
  ];
}

function boards(rows: number, width: number): SvgNode {
  const boardsAt = Array.from({ length: rows }, (_, row) =>
    rect(0, GAUGE_ROW_HEIGHT + row * CELL_HEIGHT + 106, width, 8, "shelf-board"),
  );
  return decorative(...boardsAt);
}

function description(opts: ShelfOptions): string {
  const t = opts.totals;
  const hidden = opts.hidden > 0 ? ` ${opts.hidden} more jobs are not shown.` : "";
  return `${t.jobs} jobs, ${t.passes} passed, ${t.failures} failed.${hidden}`;
}

export function specimenShelf(opts: ShelfOptions): SvgNode {
  const rows = Math.max(1, Math.ceil(opts.jars.length / JARS_PER_ROW));
  const width = JARS_PER_ROW * CELL_WIDTH;
  const height = GAUGE_ROW_HEIGHT + rows * CELL_HEIGHT;
  return instrumentSvg({
    id: opts.id,
    viewBox: `0 0 ${width} ${height}`,
    title: "Specimen shelf",
    desc: description(opts),
    className: "instrument instrument-shelf",
    children: [
      boards(rows, width),
      ...gaugeRow(opts.totals, width),
      ...opts.jars.map((jar, index) => jarLink(jar, index % JARS_PER_ROW, Math.floor(index / JARS_PER_ROW))),
    ],
  });
}
