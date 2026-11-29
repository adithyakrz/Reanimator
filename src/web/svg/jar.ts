/** Specimen_Shelf: one jar for each job with its text label and link, and the totals gauges at the shelf ends. */
import type { SvgNode } from "../components.js";
import type { Jar, LedgerTotals } from "../view-models.js";
import { gaugeAngle } from "../view-models.js";
import { arcPath, path, skull, tickPath } from "./ornaments.js";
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

const JAR_OUTLINE =
  "M-10 -38 L-10 -30 Q-26 -22 -26 -2 L-26 28 Q-26 36 -18 36 L18 36 Q26 36 26 28 L26 -2 Q26 -22 10 -30 L10 -38 Z";
function jarShape(): SvgNode[] {
  return [
    rect(-12, -46, 24, 8, "jar-lid"),
    path("M-12 -42 H12 M-8 -46 V-38 M-3 -46 V-38 M2 -46 V-38 M7 -46 V-38", "eng-dim"),
    { tag: "path", attrs: { class: "jar-glass", d: JAR_OUTLINE } },
    path("M-20 -4 Q-20 -14 -12 -20 M-20 2 V22", "eng-dim"),
    path("M-24 6 H24 M-24 12 H24", "eng-dim", { opacity: 0.6 }),
    path("M-16 24 H16", "eng"),
  ];
}
function jarDecoration(jar: Jar): SvgNode[] {
  if (jar.state === "cracked") {
    return [
      { tag: "path", attrs: { class: "jar-crack", d: CRACK_PATH, fill: "none" } },
      skull(-8, -6, 0.65, "jar-skull"),
    ];
  }
  if (jar.state === "glow") {
    return [
      { tag: "ellipse", attrs: { class: "jar-glow", cx: 0, cy: 8, rx: 16, ry: 20 } },
      path("M-12 0 q4 -6 0 -12 M0 6 q4 -6 0 -12 M10 2 q4 -6 0 -12", "eng", { class: "jar-wisp eng" }),
    ];
  }
  if (jar.state === "warming") return [{ tag: "ellipse", attrs: { class: "jar-warmth", cx: 0, cy: 14, rx: 14, ry: 14 } }];
  return [];
}
/** A small decorative jar for the accessible shelf list. */
export function jarGlyph(state: Jar["state"]): SvgNode {
  const jar: Jar = { jobId: "", label: "", state, verdictText: "", href: "" };
  return {
    tag: "svg",
    attrs: { viewBox: "-32 -52 64 96", width: 48, height: 72, class: `jar-glyph jar jar-${state}`, "data-state": state, "aria-hidden": "true", focusable: "false" },
    children: [...jarShape(), ...jarDecoration(jar)],
  };
}function jarLink(jar: Jar, column: number, row: number): SvgNode {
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
function dial(label: string, value: number, max: number, x: number): SvgNode {
  return {
    tag: "g",
    attrs: { class: "shelf-gauge", transform: `translate(${x} 40)` },
    children: [
      decorative(
        { tag: "circle", attrs: { class: "gauge-dial", cx: 0, cy: 0, r: 26, fill: "none" } },
        path(arcPath(0, 0, 21, -120, 120), "eng-dim"),
        path(tickPath(0, 0, 21, 26, Array.from({ length: 9 }, (_, i) => -120 + i * 30)), "eng"),
        needle(gaugeAngle(value, max)),
        path("M-4 0 a4 4 0 1 0 8 0 a4 4 0 1 0 -8 0", "eng"),
      ),
      textNode(`${label}: ${value} of ${max}`, 0, 46, "gauge-text", { "text-anchor": "middle" }),
    ],
  };
}function finishedJobs(totals: LedgerTotals): number {
  return totals.passes + totals.failures + totals.inconclusive;
}

function gaugeRow(totals: LedgerTotals, width: number): SvgNode[] {
  return [
    dial("Passes", totals.passes, finishedJobs(totals), width / 3),
    dial("Failures", totals.failures, finishedJobs(totals), (2 * width) / 3),
  ];
}

function boards(rows: number, width: number): SvgNode {
  const boardsAt = Array.from({ length: rows }, (_, row): SvgNode[] => [
    rect(0, GAUGE_ROW_HEIGHT + row * CELL_HEIGHT + 106, width, 8, "shelf-board"),
    path(`M0 ${GAUGE_ROW_HEIGHT + row * CELL_HEIGHT + 114} H${width} M0 ${GAUGE_ROW_HEIGHT + row * CELL_HEIGHT + 120} H${width}`, "eng-dim"),
  ]).flat();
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

