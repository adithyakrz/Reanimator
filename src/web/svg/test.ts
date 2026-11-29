/** Test Instrument: an oscilloscope strip chart with one tick for each property. */
import type { SvgNode } from "../components.js";
import type { StepStatus } from "../../pipeline/events.js";
import type { StripChart, StripTick } from "../view-models.js";
import { path } from "./ornaments.js";
import { decorative, instrumentSvg, line, shortLabel, textNode } from "./shared.js";

export const MAX_LABELLED_TICKS = 12;
const LABEL_LENGTH = 14;
const SPIKE_HALF_WIDTH = 6;
const MARK = 4;

export interface TestOptions {
  id: string;
  chart: StripChart;
  status: StepStatus;
}

function tracePoints(chart: StripChart): string {
  const points = [`0,${chart.baseline}`];
  for (const tick of chart.ticks) {
    points.push(
      `${tick.x - SPIKE_HALF_WIDTH},${chart.baseline}`,
      `${tick.x},${tick.y}`,
      `${tick.x + SPIKE_HALF_WIDTH},${chart.baseline}`,
    );
  }
  points.push(`${chart.width},${chart.baseline}`);
  return points.join(" ");
}

function crossPath(x: number, y: number): string {
  return `M${x - MARK} ${y - MARK} L${x + MARK} ${y + MARK} M${x - MARK} ${y + MARK} L${x + MARK} ${y - MARK}`;
}

function tickNode(tick: StripTick, labelled: boolean, chartHeight: number): SvgNode {
  const mark: SvgNode =
    tick.result === "pass"
      ? { tag: "circle", attrs: { cx: tick.x, cy: tick.y, r: MARK, class: "tick-mark tick-pass-mark" } }
      : { tag: "path", attrs: { d: crossPath(tick.x, tick.y), class: "tick-mark tick-fail-mark" } };
  const children: SvgNode[] = [{ tag: "title", text: tick.label }, mark];
  if (labelled) {
    const y = chartHeight - 4;
    children.push(
      textNode(shortLabel(tick.functionName, LABEL_LENGTH), tick.x, y, "tick-label", {
        transform: `rotate(-60 ${tick.x} ${y})`,
      }),
    );
  }
  return {
    tag: "g",
    attrs: { class: `tick tick-${tick.result}`, "data-result": tick.result },
    children,
  };
}

function graticule(chart: StripChart): SvgNode {
  const lines: SvgNode[] = [];
  for (let x = 0; x <= chart.width; x += 40) lines.push(line(x, 0, x, chart.height, "graticule"));
  for (let y = 0; y <= chart.height; y += 40) lines.push(line(0, y, chart.width, y, "graticule"));
  return decorative(...lines);
}

function bezel(chart: StripChart): SvgNode {
  const { width, height } = chart;
  const rulerTicks = Array.from({ length: Math.floor(width / 10) + 1 }, (_, i) => `M${i * 10} 0 V${i % 4 === 0 ? 8 : 4}`).join(" ");
  const corner = (x: number, y: number, dx: number, dy: number): string => `M${x} ${y + dy * 14} V${y} H${x + dx * 14}`;
  return decorative(
    path(rulerTicks, "eng-dim"),
    path(`M0 ${chart.baseline} H${width}`, "eng-dim"),
    path(
      [corner(1, 1, 1, 1), corner(width - 1, 1, -1, 1), corner(1, height - 1, 1, -1), corner(width - 1, height - 1, -1, -1)].join(" "),
      "eng",
    ),
    path(`M${width * 0.5} 0 V${height}`, "eng-dim"),
  );
}
function describe(chart: StripChart, status: StepStatus): string {
  if (chart.empty) return `No properties yet. Test step: ${status}.`;
  const passed = chart.ticks.filter((t) => t.result === "pass").length;
  const failed = chart.ticks.length - passed;
  const labels = chart.ticks.map((t) => t.label).join("; ");
  return `${chart.ticks.length} properties, ${passed} pass, ${failed} fail. ${labels}. Test step: ${status}.`;
}

function traceClass(chart: StripChart, status: StepStatus): string {
  return chart.empty && status === "failed" ? "trace trace-fail" : "trace";
}

export function testInstrument(opts: TestOptions): SvgNode {
  const { chart, status, id } = opts;
  const labelled = chart.ticks.length <= MAX_LABELLED_TICKS;
  const active: Record<string, string> = chart.empty && status === "running" ? { "data-active": "true" } : {};
  const title = chart.empty
    ? "Test strip chart: no properties yet"
    : `Test strip chart: ${chart.ticks.length} properties, ${chart.ticks.filter((t) => t.result === "pass").length} pass, ${chart.ticks.filter((t) => t.result === "fail").length} fail`;
  const children: SvgNode[] = [
    graticule(chart),
    bezel(chart),
    {
      tag: "polyline",
      attrs: { points: tracePoints(chart), class: "trace-glow", fill: "none" },
    },
    {
      tag: "polyline",
      attrs: { points: tracePoints(chart), class: traceClass(chart, status), fill: "none", ...active },
    },
    ...(status === "failed" && !chart.empty
      ? [line(chart.ticks[chart.ticks.length - 1]!.x + SPIKE_HALF_WIDTH, chart.baseline, chart.width, chart.baseline, "trace-end trace-fail")]
      : []),
    ...chart.ticks.map((tick) => tickNode(tick, labelled, chart.height)),
    ...(chart.empty ? [textNode("No properties yet", chart.width / 2, chart.baseline - 12, "chart-empty", { "text-anchor": "middle" })] : []),
    ...(!labelled && !chart.empty
      ? [textNode(`${chart.ticks.length} properties, labels in the table`, 8, 14, "chart-note")]
      : []),
  ];
  return instrumentSvg({
    id,
    viewBox: `0 0 ${chart.width} ${chart.height}`,
    title,
    desc: describe(chart, status),
    className: "instrument instrument-test",
    children,
  });
}

