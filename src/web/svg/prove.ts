/** Prove Instrument: a certificate with the verdict, coverage, seed, Disclaimer, and Report_Hash. */
import type { SvgNode } from "../components.js";
import type { EquivalenceReport } from "../../report/report.js";
import { plainTerms, reportView, STEP_LABEL } from "../view-models.js";
import { path, skull } from "./ornaments.js";
import { decorative, instrumentSvg, rect, textNode } from "./shared.js";

export type HashState =
  | { kind: "computing" }
  | { kind: "ready"; hex: string }
  | { kind: "unavailable" };

export const HASH_LABEL = "SHA-256 of report.json (the downloaded file)";
export const HASH_NOT_SIGNATURE = "A hash of the report. It is not a digital signature.";
export const HASH_COMPUTING = "Computing hash...";
export const HASH_UNAVAILABLE = "Hash unavailable in this browser.";
export const NOT_SEALED = "Not sealed yet";
const HASH_LINE_LENGTH = 32;

export interface ProveOptions {
  id: string;
  report: EquivalenceReport | null;
  hash: HashState;
  /** The report page states the Disclaimer once, in its verdict banner, so it leaves it off the certificate. */
  showDisclaimer?: boolean;
}

function hashLines(hash: HashState): string[] {
  if (hash.kind === "computing") return [HASH_COMPUTING];
  if (hash.kind === "unavailable") return [HASH_UNAVAILABLE];
  return [hash.hex.slice(0, HASH_LINE_LENGTH), hash.hex.slice(HASH_LINE_LENGTH)].filter((l) => l !== "");
}

function hashDescription(hash: HashState): string {
  return hash.kind === "ready" ? `SHA-256 ${hash.hex}` : hashLines(hash).join(" ");
}

function certCorners(): string {
  const spots: [number, number, number, number][] = [[16, 16, 1, 1], [344, 16, -1, 1], [16, 304, 1, -1], [344, 304, -1, -1]];
  return spots
    .map(([x, y, dx, dy]) => `M${x} ${y + dy * 30} V${y + dy * 8} Q${x} ${y} ${x + dx * 8} ${y} H${x + dx * 30} M${x + dx * 8} ${y + dy * 14} L${x + dx * 14} ${y + dy * 8} L${x + dx * 20} ${y + dy * 14} L${x + dx * 14} ${y + dy * 20} Z`)
    .join(" ");
}
function paper(): SvgNode[] {
  return [
    rect(4, 4, 352, 312, "cert-paper", { rx: 4 }),
    decorative(
      rect(12, 12, 336, 296, "cert-border"),
      rect(16, 16, 328, 288, "cert-border-inner"),
      path(certCorners(), "cert-ornament"),
      path("M120 112 H240 M150 118 H210 M176 108 L180 104 L184 108 L180 112 Z", "cert-ornament"),
      path("M24 40 H34 M326 40 H336 M24 280 H34 M326 280 H336", "cert-ornament"),
    ),
  ];
}
function seal(failed: boolean): SvgNode[] {
  const rays = Array.from({ length: 24 }, (_, i) => {
    const a = (i * 15 * Math.PI) / 180;
    return `M${(180 + 44 * Math.sin(a)).toFixed(1)} ${(70 - 44 * Math.cos(a)).toFixed(1)} L${(180 + 50 * Math.sin(a)).toFixed(1)} ${(70 - 50 * Math.cos(a)).toFixed(1)}`;
  }).join(" ");
  return [
    decorative(path(rays, "seal-rays"), path("M138 70 a42 42 0 1 0 84 0 a42 42 0 1 0 -84 0", "seal-ring")),
    ...(failed ? [decorative(skull(84, 58, 0.9, "seal-skull"), skull(252, 58, 0.9, "seal-skull"))] : []),
  ];
}
function unsealed(opts: ProveOptions): SvgNode {
  return instrumentSvg({
    id: opts.id,
    viewBox: "0 0 360 320",
    title: `Prove: ${NOT_SEALED}`,
    desc: `${NOT_SEALED}. No report exists yet.`,
    className: "instrument instrument-prove",
    children: [
      ...paper(),
      textNode(NOT_SEALED, 180, 140, "cert-unsealed", { "text-anchor": "middle" }),
    ],
  });
}

function sealed(opts: ProveOptions, report: EquivalenceReport): SvgNode {
  const view = reportView(report);
  const seed = `Seed ${report.seed} (${report.seedSource})`;
  const cases = `Cases per property: ${report.casesPerProperty}`;
  const hashText = hashLines(opts.hash);
  const stopped = report.stoppedAt ? ` Stopped at ${STEP_LABEL[report.stoppedAt.step]}: ${plainTerms(report.stoppedAt.reason)}.` : "";
  const disclaimer = opts.showDisclaimer === false ? [] : [report.disclaimer];
  const lift = disclaimer.length === 0 ? 14 : 0;
  const desc =
    `Verdict ${view.verdictText}. ${view.coverage}. ${seed}. ${cases}.${stopped} ` +
    `${[...disclaimer, ""].join(" ")}${HASH_LABEL}: ${hashDescription(opts.hash)}. ${HASH_NOT_SIGNATURE}`;
  return instrumentSvg({
    id: opts.id,
    viewBox: "0 0 360 320",
    title: `Prove: certificate ${view.verdictText}`,
    desc,
    className: "instrument instrument-prove",
    children: [
      ...paper(),
      {
        tag: "g",
        attrs: { class: `cert-seal ${view.verdictClass}`, "data-verdict": view.verdictText },
        children: [
          ...seal(view.verdictClass === "verdict-fail"),
          { tag: "circle", attrs: { cx: 180, cy: 70, r: 40, class: "seal-disc" } },
          textNode(view.verdictText, 180, 76, "cert-verdict", { "text-anchor": "middle" }),
        ],
      },
      textNode(view.coverage, 180, 134, "cert-coverage", { "text-anchor": "middle" }),
      textNode(seed, 180, 154, "cert-seed", { "text-anchor": "middle" }),
      textNode(cases, 180, 174, "cert-cases", { "text-anchor": "middle" }),
      ...disclaimer.map((text) => textNode(text, 180, 200, "cert-disclaimer", { "text-anchor": "middle" })),
      textNode(HASH_LABEL, 180, 226 - lift, "cert-hash-label", { "text-anchor": "middle" }),
      ...hashText.map((text, i) =>
        textNode(text, 180, 244 - lift + i * 14, "cert-hash", { "text-anchor": "middle", "data-hash-state": opts.hash.kind }),
      ),
      textNode(HASH_NOT_SIGNATURE, 180, 244 - lift + hashText.length * 14 + 6, "cert-hash-note", { "text-anchor": "middle" }),
    ],
  });
}

export function proveInstrument(opts: ProveOptions): SvgNode {
  return opts.report === null ? unsealed(opts) : sealed(opts, opts.report);
}


