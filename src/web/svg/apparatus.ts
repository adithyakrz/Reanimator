/** Apparatus: a Tesla coil whose look follows the Apparatus_State. */
import type { SvgNode } from "../components.js";
import type { ApparatusState, ProgressState } from "../view-models.js";
import { arcsOn, STEP_ORDER } from "../view-models.js";
import { decorative, instrumentSvg, line, rect, textNode } from "./shared.js";

export interface ApparatusOptions {
  id: string;
  state: ApparatusState;
  progress: ProgressState;
  functionsCompared?: number;
}

const ARC_COUNT: Record<ApparatusState, number> = {
  dormant: 0,
  charging: 2,
  discharging: 5,
  alive: 0,
  failed: 0,
  inconclusive: 0,
};

const TUBE_TONE: Record<ApparatusState, string> = {
  dormant: "dark",
  charging: "amber",
  discharging: "phosphor",
  alive: "phosphor",
  failed: "dark",
  inconclusive: "amber-dim",
};

const GAUGE_TONE: Record<ApparatusState, string> = {
  dormant: "brass",
  charging: "brass",
  discharging: "brass",
  alive: "pass",
  failed: "fail",
  inconclusive: "warn",
};

const TUBE_X = [70, 130, 190, 250];
const GAUGE_WIDTH = 200;

export function chargeFraction(state: ApparatusState, progress: ProgressState): number {
  switch (state) {
    case "dormant":
      return 0;
    case "charging":
      return (["analyze", "test", "patch"] as const).filter((s) => progress.steps[s].status === "succeeded").length / 4;
    case "failed":
      return 0.25;
    case "inconclusive":
      return 0.5;
    default:
      return 1;
  }
}

function failureText(progress: ProgressState): string {
  if (progress.error !== undefined) return progress.error;
  const step = STEP_ORDER.find((s) => progress.steps[s].status === "failed");
  if (step === undefined) return "The verdict is fail.";
  const reason = progress.steps[step].reason;
  return reason === undefined ? `${step} failed.` : `${step} failed: ${reason}`;
}

export function apparatusText(opts: ApparatusOptions): string {
  const { state, progress } = opts;
  switch (state) {
    case "dormant":
      return "Dormant. Waiting for a specimen.";
    case "charging":
      return `Charging. ${STEP_ORDER.find((s) => progress.steps[s].status === "running") ?? "Waiting"} is running.`;
    case "discharging":
      return "Discharging. Proving equivalence.";
    case "alive":
      return "Alive. The patched package matched on every compared case.";
    case "failed":
      return `Failed. ${failureText(progress)}`;
    case "inconclusive":
      return opts.functionsCompared === 0 ? "Inconclusive. No functions were compared." : "Inconclusive.";
  }
}

function arcs(count: number): SvgNode[] {
  return Array.from({ length: count }, (_, i): SvgNode => {
    const dx = (i % 2 === 0 ? 1 : -1) * (14 + i * 8);
    const reach = count > 2 ? 60 : 30;
    return {
      tag: "path",
      attrs: { d: `M160 52 L${160 + dx} ${52 - reach / 2} L${160 + dx / 2} ${52 - reach}`, class: "arc", fill: "none" },
    };
  });
}

function tubes(state: ApparatusState): SvgNode[] {
  const tone = TUBE_TONE[state];
  return TUBE_X.map((x, i): SvgNode => ({
    tag: "rect",
    attrs: {
      x,
      y: 290,
      width: 24,
      height: 40,
      rx: 8,
      class: `tube tube-${tone}${state === "failed" && i === 0 ? " tube-cracked" : ""}`,
      "data-tone": tone,
    },
  }));
}

function crack(): SvgNode {
  return { tag: "path", attrs: { d: "M72 292 L80 306 L74 316 L84 328", class: "crack", fill: "none" } };
}

export function apparatusInstrument(opts: ApparatusOptions): SvgNode {
  const { state, progress, id } = opts;
  const text = apparatusText(opts);
  const fraction = chargeFraction(state, progress);
  const arcState = arcsOn(state) ? "on" : "off";
  const svg = instrumentSvg({
    id,
    viewBox: "0 0 320 360",
    title: `Apparatus: ${state}`,
    desc: `${text} Charge ${fraction}. Arcs ${arcState}.`,
    className: `instrument instrument-apparatus apparatus-${state}`,
    children: [
      decorative(rect(120, 60, 80, 200, "coil-body"), rect(60, 260, 200, 20, "coil-base")),
      { tag: "circle", attrs: { cx: 160, cy: 48, r: 18, class: `electrode electrode-${state}` } },
      ...arcs(ARC_COUNT[state]),
      ...tubes(state),
      ...(state === "failed" ? [crack()] : []),
      rect(60, 340, GAUGE_WIDTH, 6, "gauge-track"),
      rect(60, 340, GAUGE_WIDTH * fraction, 6, `gauge-fill gauge-${GAUGE_TONE[state]}`, { "data-fraction": fraction }),
      line(60, 336, 60, 350, "gauge-tick"),
      textNode(state.charAt(0).toUpperCase() + state.slice(1), 160, 20, "apparatus-text", { "text-anchor": "middle" }),
    ],
  });
  return { ...svg, attrs: { ...svg.attrs, "data-state": state, "data-arcs": arcState } };
}
