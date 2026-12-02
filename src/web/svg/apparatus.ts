/** Apparatus: a coil flanked by one glass tube per stage. The tubes follow the step statuses, the coil the Apparatus_State. */
import type { SvgNode } from "../components.js";
import type { StepStatus } from "../../pipeline/events.js";
import type { StepName } from "../../report/report.js";
import type { ApparatusState, ProgressState } from "../view-models.js";
import {
  arcsOn,
  NO_PATCH_LABEL,
  noPatchSentence,
  noPatchStep,
  plainTerms,
  STAGE_STATE_LABEL,
  stageCardFor,
  STEP_LABEL,
  STEP_ORDER,
} from "../view-models.js";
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

export type TubeMark = "none" | "spark" | "check" | "skull";

const ARC_COUNT: Record<ApparatusState, number> = {
  dormant: 0,
  charging: 2,
  discharging: 5,
  alive: 0,
  failed: 0,
  inconclusive: 0,
  settled: 0,
};

const STATE_LABEL: Readonly<Record<ApparatusState, string>> = {
  dormant: "Dormant",
  charging: "Charging",
  discharging: "Discharging",
  alive: "Alive",
  failed: "Failed",
  inconclusive: "Inconclusive",
  settled: NO_PATCH_LABEL,
};

const NAMEPLATE_TONE: Record<ApparatusState, string> = {
  dormant: "muted",
  charging: "amber",
  discharging: "amber",
  alive: "pass",
  failed: "fail",
  inconclusive: "amber",
  settled: "neutral",
};
const NAMEPLATE_SHORT = 12;

const TUBE_MARK: Readonly<Record<StepStatus, TubeMark>> = {
  pending: "none",
  running: "spark",
  succeeded: "check",
  failed: "skull",
};

const TUBE_CX: Record<StepName, number> = { analyze: 46, test: 126, patch: 274, prove: 354 };
const TUBE_HALF = 20;
const TUBE_TOP = 40;
const TUBE_BOTTOM = 210;
const MARK_Y = 128;
const COIL_X = 200;
const ELECTRODE_Y = 22;
const PLATE_Y = 242;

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

/** The plain cause under the drawing. The nameplate already names the state, so running states do not repeat it. */
export function apparatusText(opts: ApparatusOptions): string {
  const { state, progress } = opts;
  switch (state) {
    case "dormant":
      return "Waiting for a specimen.";
    case "charging":
    case "discharging":
      return runningText(progress);
    case "alive":
      return opts.cause ?? "Alive.";
    case "failed":
      return progress.error === undefined && opts.cause !== undefined ? opts.cause : failureText(progress);
    case "inconclusive":
      return opts.cause ?? (opts.functionsCompared === 0 ? "Inconclusive. No functions were compared." : "Inconclusive.");
    case "settled": {
      const step = noPatchStep(progress);
      return step === null ? `${NO_PATCH_LABEL}.` : noPatchSentence(step, progress.steps[step]);
    }
  }
}

export function stagesText(progress: ProgressState): string {
  const parts = STEP_ORDER.map((step) => `${STEP_LABEL[step]} ${STAGE_STATE_LABEL[stageCardFor(step, progress.steps[step])].toLowerCase()}`);
  return `Stages: ${parts.join(", ")}.`;
}

function jagged(x1: number, y1: number, x2: number, y2: number, swing: number): string {
  const segments = 6;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const length = Math.hypot(dx, dy) || 1;
  const nx = -dy / length;
  const ny = dx / length;
  const points = Array.from({ length: segments - 1 }, (_, i) => {
    const t = (i + 1) / segments;
    const offset = (i % 2 === 0 ? 1 : -1) * swing * (1 - Math.abs(0.5 - t));
    return `L${(x1 + dx * t + nx * offset).toFixed(1)} ${(y1 + dy * t + ny * offset).toFixed(1)}`;
  });
  return `M${x1} ${y1} ${points.join(" ")} L${x2} ${y2}`;
}

function arcTarget(progress: ProgressState): StepName {
  return STEP_ORDER.find((s) => progress.steps[s].status === "running") ?? STEP_ORDER.find((s) => progress.steps[s].status === "pending") ?? "prove";
}

function arcPaths(state: ApparatusState, progress: ProgressState): string[] {
  if (ARC_COUNT[state] === 0) return [];
  const target = state === "discharging" ? "prove" : arcTarget(progress);
  const tx = TUBE_CX[target];
  const side = tx < COIL_X ? -1 : 1;
  const sx = COIL_X + side * 11;
  const toTube = [jagged(sx, ELECTRODE_Y, tx, TUBE_TOP - 1, 7), jagged(sx, ELECTRODE_Y + 4, tx - side * 6, TUBE_TOP + 2, -9)];
  if (state === "charging") return toTube;
  return [
    ...toTube,
    jagged(COIL_X - 6, ELECTRODE_Y - 11, COIL_X - 40, 2, 5),
    jagged(COIL_X + 6, ELECTRODE_Y - 11, COIL_X + 34, 2, -5),
    jagged(COIL_X - 11, ELECTRODE_Y, TUBE_CX.test, TUBE_TOP - 1, 6),
  ];
}

function arcs(state: ApparatusState, progress: ProgressState): SvgNode[] {
  const paths = arcPaths(state, progress);
  return [
    ...paths.map((d): SvgNode => ({ tag: "path", attrs: { d, class: "arc-glow", fill: "none" } })),
    ...paths.map((d): SvgNode => ({ tag: "path", attrs: { d, class: "arc", fill: "none" } })),
  ];
}

function tubeShape(cx: number, half: number, top: number, bottom: number): string {
  return `M${cx - half} ${bottom} V${top + half} A${half} ${half} 0 0 1 ${cx + half} ${top + half} V${bottom} Z`;
}

function tubeMark(cx: number, mark: TubeMark): SvgNode[] {
  switch (mark) {
    case "none":
      return [];
    case "check":
      return [path(`M${cx - 9} ${MARK_Y} l6 7 l13 -15`, "tube-mark")];
    case "spark":
      return [path(`M${cx + 5} ${MARK_Y - 16} L${cx - 8} ${MARK_Y + 2} H${cx} L${cx - 5} ${MARK_Y + 17} L${cx + 9} ${MARK_Y - 3} H${cx + 1} Z`, "tube-spark")];
    case "skull":
      return [skull(cx - 12, MARK_Y - 12, 1, "tube-skull")];
  }
}

function tubeCrack(cx: number): SvgNode {
  const top = TUBE_TOP + 10;
  return path(
    `M${cx + 15} ${top} L${cx + 6} ${top + 14} L${cx + 13} ${top + 24} L${cx + 3} ${top + 38} M${cx + 6} ${top + 14} L${cx - 2} ${top + 18}`,
    "tube-crack",
  );
}

function tube(step: StepName, status: StepStatus, settled: boolean): SvgNode {
  const cx = TUBE_CX[step];
  const mark = settled ? "none" : TUBE_MARK[status];
  const lit = status !== "pending";
  const children: SvgNode[] = [
    ...(status === "succeeded" ? [path(tubeShape(cx, TUBE_HALF + 6, TUBE_TOP - 6, TUBE_BOTTOM), "tube-halo")] : []),
    path(tubeShape(cx, TUBE_HALF, TUBE_TOP, TUBE_BOTTOM), "tube-glass"),
    ...(lit ? [path(tubeShape(cx, TUBE_HALF - 4, TUBE_TOP + 4, TUBE_BOTTOM - 2), "tube-fill")] : []),
    decorative(
      path(
        `M${cx - 7} ${TUBE_BOTTOM} V${TUBE_BOTTOM - 16} H${cx + 7} V${TUBE_BOTTOM} M${cx} ${TUBE_TOP + 6} V${TUBE_TOP + 18} M${cx - 6} ${TUBE_TOP + 18} H${cx + 6}`,
        "tube-filament",
      ),
      path(`M${cx - TUBE_HALF + 5} ${TUBE_TOP + 26} V${TUBE_BOTTOM - 26}`, "tube-shine"),
    ),
    ...tubeMark(cx, mark),
    ...(status === "failed" && !settled ? [tubeCrack(cx)] : []),
  ];
  const shown = settled ? "settled" : status;
  return {
    tag: "g",
    attrs: { class: `stage-tube stage-tube-${shown}`, "data-step": step, "data-status": shown, "data-mark": mark },
    children,
  };
}

function socket(cx: number): SvgNode[] {
  return [
    rect(cx - 24, TUBE_BOTTOM, 48, 12, "coil-base"),
    path(`M${cx - 18} ${TUBE_BOTTOM + 4} H${cx + 18} M${cx - 18} ${TUBE_BOTTOM + 8} H${cx + 18}`, "eng-dim"),
  ];
}

function labelPlate(step: StepName): SvgNode[] {
  const cx = TUBE_CX[step];
  return [
    decorative(
      rect(cx - 36, PLATE_Y, 72, 26, "label-plate"),
      path(`M${cx - 31} ${PLATE_Y + 13} h.1 M${cx + 31} ${PLATE_Y + 13} h.1`, "plate-rivet"),
    ),
    textNode(STEP_LABEL[step], cx, PLATE_Y + 18, "tube-label", { "text-anchor": "middle" }),
  ];
}

function nameplate(state: ApparatusState): SvgNode[] {
  return [
    decorative(
      rect(124, 280, 152, 30, "nameplate"),
      rect(128, 284, 144, 22, "nameplate-inner"),
      path("M132 295 h.1 M268 295 h.1", "plate-rivet"),
    ),
    textNode(STATE_LABEL[state], COIL_X, 301, `nameplate-text nameplate-${NAMEPLATE_TONE[state]}${STATE_LABEL[state].length > NAMEPLATE_SHORT ? " nameplate-long" : ""}`, {
      "text-anchor": "middle",
      "data-state": state,
    }),
  ];
}

function coil(): SvgNode[] {
  const rings = Array.from({ length: 16 }, (_, i) => {
    const y = 62 + i * 9.2;
    return `M178 ${y.toFixed(1)} Q${COIL_X} ${(y + 5).toFixed(1)} 222 ${y.toFixed(1)}`;
  });
  return [
    rect(178, 52, 44, 158, "coil-body"),
    path(rings.join(" "), "eng"),
    path("M184 56 V206 M216 56 V206", "eng-dim"),
    path("M168 210 H232 L238 222 H162 Z", "coil-base"),
    ring(COIL_X, 40, 36, 8, "eng"),
    ring(COIL_X, 40, 26, 4, "eng-dim"),
    path("M200 48 V52 M190 47 V52 M210 47 V52", "eng"),
  ];
}

function cabinet(hatchId: string): SvgNode[] {
  return [
    rect(6, 222, 388, 10, "coil-base"),
    rect(14, 232, 372, 86, "coil-body"),
    rect(14, 312, 372, 6, "eng-hatched", { fill: `url(#${hatchId})` }),
    path("M22 236 V308 M378 236 V308 M22 276 H118 M282 276 H378", "eng-dim"),
    path("M70 217 H102 M150 217 H162 M238 217 H250 M298 217 H330", "eng"),
    path("M8 318 H392 V322 H8 Z M20 322 V327 H44 V322 M356 322 V327 H380 V322", "eng"),
  ];
}

function failurePlate(): SvgNode {
  return decorative(rect(182, 108, 36, 40, "skull-plate"), skull(188, 115, 1, "apparatus-skull"));
}

export function apparatusInstrument(opts: ApparatusOptions): SvgNode {
  const { state, id, progress } = opts;
  const arcState = arcsOn(state) ? "on" : "off";
  const svg = instrumentSvg({
    id,
    viewBox: "0 0 400 330",
    title: `Apparatus: ${STATE_LABEL[state]}`,
    desc: `${apparatusText(opts)} ${stagesText(progress)} Arcs ${arcState === "on" ? "running" : "off"}.`,
    className: `instrument instrument-apparatus apparatus-${state}`,
    children: [
      { tag: "defs", children: [hatchPattern(`${id}-hatch`)] },
      decorative(...cabinet(`${id}-hatch`), ...coil(), ...STEP_ORDER.flatMap((step) => socket(TUBE_CX[step]))),
      { tag: "circle", attrs: { cx: COIL_X, cy: ELECTRODE_Y, r: 12, class: `electrode electrode-${state}` } },
      ...(state === "failed" ? [failurePlate()] : []),
      ...STEP_ORDER.map((step) => tube(step, progress.steps[step].status, state === "settled" && noPatchStep(progress) === step)),
      ...arcs(state, progress),
      ...STEP_ORDER.flatMap(labelPlate),
      ...nameplate(state),
    ],
  });
  return { ...svg, attrs: { ...svg.attrs, "data-state": state, "data-arcs": arcState } };
}
