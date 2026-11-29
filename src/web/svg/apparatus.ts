/** Apparatus: a Tesla coil whose look follows the Apparatus_State. */
import type { SvgNode } from "../components.js";
import type { ApparatusState, ProgressState } from "../view-models.js";
import { arcsOn, plainTerms, STEP_LABEL, STEP_ORDER } from "../view-models.js";
import { hatchPattern, path, ring, skull } from "./ornaments.js";
import { decorative, instrumentSvg, rect, textNode } from "./shared.js";

export interface ApparatusOptions {
  id: string;
  state: ApparatusState;
  progress: ProgressState;
  functionsCompared?: number;
  /** Plain sentence from the finished report, e.g. apparatusCause(report). */
  cause?: string;
}

const ARC_COUNT: Record<ApparatusState, number> = {
  dormant: 0,
  charging: 2,
  discharging: 5,
  alive: 0,
  failed: 0,
  inconclusive: 0,
};

const STATE_LABEL: Record<ApparatusState, string> = {
  dormant: "Dormant",
  charging: "Charging",
  discharging: "Discharging",
  alive: "Alive",
  failed: "Failed",
  inconclusive: "Inconclusive",
};

const TUBE_TONE: Record<ApparatusState, string> = {
  dormant: "dark",
  charging: "amber",
  discharging: "phosphor",
  alive: "phosphor",
  failed: "dark",
  inconclusive: "amber-dim",
};

const TUBE_X = [70, 130, 190, 250];

function sentence(text: string): string {
  const trimmed = text.trim();
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

function failureText(progress: ProgressState): string {
  if (progress.error !== undefined) return `Failed: ${sentence(plainTerms(progress.error))}`;
  const step = STEP_ORDER.find((s) => progress.steps[s].status === "failed");
  if (step === undefined) return "Failed in Prove: the comparison found mismatches or timeouts.";
  const reason = progress.steps[step].reason;
  return reason === undefined ? `Stopped at ${STEP_LABEL[step]}.` : `Stopped at ${STEP_LABEL[step]}: ${sentence(plainTerms(reason))}`;
}

function runningText(progress: ProgressState): string {
  const step = STEP_ORDER.find((s) => progress.steps[s].status === "running");
  return step === undefined ? "Waiting for the next stage." : `${STEP_LABEL[step]} is running.`;
}

export function apparatusText(opts: ApparatusOptions): string {
  const { state, progress } = opts;
  switch (state) {
    case "dormant":
      return "Dormant. Waiting for a specimen.";
    case "charging":
      return `Charging. ${runningText(progress)}`;
    case "discharging":
      return "Discharging. Proving equivalence.";
    case "alive":
      return opts.cause ?? "Alive.";
    case "failed":
      return progress.error === undefined && opts.cause !== undefined ? opts.cause : failureText(progress);
    case "inconclusive":
      return opts.cause ?? (opts.functionsCompared === 0 ? "Inconclusive. No functions were compared." : "Inconclusive.");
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
function arcGlow(count: number): SvgNode[] {
  return arcs(count).map((arc) => ({ ...arc, attrs: { ...arc.attrs, class: "arc-glow" } }));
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
function tubeDetails(): SvgNode[] {
  return TUBE_X.map((x) =>
    path(`M${x + 6} 296 V324 M${x + 18} 296 V324 M${x + 6} 310 H${x + 18} M${x + 3} 334 H${x + 21} M${x + 5} 286 H${x + 19}`, "eng-dim"),
  );
}
function coilWindings(): SvgNode[] {
  const rings = Array.from({ length: 16 }, (_, i) => {
    const y = 78 + i * 11;
    return `M122 ${y} Q160 ${y + 9} 198 ${y}`;
  });
  return [
    path("M126 70 L120 258 M194 70 L200 258", "eng"),
    path(rings.join(" "), "eng"),
    path("M130 74 L126 254", "eng-dim"),
    path("M136 70 V256 M184 70 V256", "eng-dim"),
  ];
}
function toroid(): SvgNode[] {
  return [ring(160, 48, 34, 9, "eng"), ring(160, 48, 24, 5, "eng-dim"), path("M160 66 V72 M148 68 V74 M172 68 V74", "eng")];
}
function plinth(hatchId: string): SvgNode[] {
  return [
    rect(60, 260, 200, 20, "coil-base"),
    rect(60, 260, 200, 20, "eng-hatched", { fill: `url(#${hatchId})` }),
    path("M48 280 H272 V288 H48 Z M40 288 H280 V296 H40 Z", "eng"),
    path("M70 264 H250 M70 270 H250", "eng-dim"),
    path("M100 260 V280 M160 260 V280 M220 260 V280", "eng-dim"),
  ];
}
function posts(): SvgNode[] {
  return [
    path("M86 262 V150 C86 130 100 120 112 120 M234 262 V150 C234 130 220 120 208 120", "eng"),
    path("M80 150 H92 M228 150 H240 M80 190 H92 M228 190 H240", "eng-dim"),
    path("M80 144 l6 -8 l6 8 M228 144 l6 -8 l6 8", "eng"),
  ];
}
function crack(): SvgNode {
  return { tag: "path", attrs: { d: "M72 292 L80 306 L74 316 L84 328", class: "crack", fill: "none" } };
}export function apparatusInstrument(opts: ApparatusOptions): SvgNode {
  const { state, id } = opts;
  const text = apparatusText(opts);
  const arcState = arcsOn(state) ? "on" : "off";
  const svg = instrumentSvg({
    id,
    viewBox: "0 -56 320 396",
    title: `Apparatus: ${STATE_LABEL[state]}`,
    desc: `${text} Arcs ${arcState === "on" ? "running" : "off"}.`,
    className: `instrument instrument-apparatus apparatus-${state}`,
    children: [
      { tag: "defs", children: [hatchPattern(`${id}-hatch`)] },
      decorative(rect(120, 60, 80, 200, "coil-body"), ...coilWindings(), ...toroid(), ...posts(), ...plinth(`${id}-hatch`), ...tubeDetails()),
      { tag: "circle", attrs: { cx: 160, cy: 48, r: 18, class: `electrode electrode-${state}` } },
      ...arcGlow(ARC_COUNT[state]),
      ...arcs(ARC_COUNT[state]),
      ...tubes(state),
      ...(state === "failed" ? [crack(), decorative(rect(136, 118, 48, 52, "skull-plate"), skull(148, 128, 1.05, "apparatus-skull"))] : []),
      textNode(STATE_LABEL[state], 160, -32, "apparatus-text", { "text-anchor": "middle" }),
    ],
  });
  return { ...svg, attrs: { ...svg.attrs, "data-state": state, "data-arcs": arcState } };
}


