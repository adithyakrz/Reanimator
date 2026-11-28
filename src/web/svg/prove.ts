/** Prove Instrument: a certificate with the verdict, coverage, seed, Disclaimer, and Report_Hash. */
import type { SvgNode } from "../components.js";
import type { EquivalenceReport } from "../../report/report.js";
import { reportView } from "../view-models.js";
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
}

function hashLines(hash: HashState): string[] {
  if (hash.kind === "computing") return [HASH_COMPUTING];
  if (hash.kind === "unavailable") return [HASH_UNAVAILABLE];
  return [hash.hex.slice(0, HASH_LINE_LENGTH), hash.hex.slice(HASH_LINE_LENGTH)].filter((l) => l !== "");
}

function hashDescription(hash: HashState): string {
  return hash.kind === "ready" ? `SHA-256 ${hash.hex}` : hashLines(hash).join(" ");
}

function paper(): SvgNode[] {
  return [
    rect(4, 4, 352, 312, "cert-paper", { rx: 4 }),
    decorative(rect(12, 12, 336, 296, "cert-border"), rect(16, 16, 328, 288, "cert-border-inner")),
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
  const stopped = report.stoppedAt ? ` Stopped at ${report.stoppedAt.step}: ${report.stoppedAt.reason}.` : "";
  const desc =
    `Verdict ${view.verdictText}. ${view.coverage}. ${seed}. ${cases}.${stopped} ` +
    `${report.disclaimer} ${HASH_LABEL}: ${hashDescription(opts.hash)}. ${HASH_NOT_SIGNATURE}`;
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
          { tag: "circle", attrs: { cx: 180, cy: 70, r: 40, class: "seal-disc" } },
          textNode(view.verdictText, 180, 76, "cert-verdict", { "text-anchor": "middle" }),
        ],
      },
      textNode(view.coverage, 180, 134, "cert-coverage", { "text-anchor": "middle" }),
      textNode(seed, 180, 154, "cert-seed", { "text-anchor": "middle" }),
      textNode(cases, 180, 174, "cert-cases", { "text-anchor": "middle" }),
      textNode(report.disclaimer, 180, 200, "cert-disclaimer", { "text-anchor": "middle" }),
      textNode(HASH_LABEL, 180, 226, "cert-hash-label", { "text-anchor": "middle" }),
      ...hashText.map((text, i) =>
        textNode(text, 180, 244 + i * 14, "cert-hash", { "text-anchor": "middle", "data-hash-state": opts.hash.kind }),
      ),
      textNode(HASH_NOT_SIGNATURE, 180, 244 + hashText.length * 14 + 6, "cert-hash-note", { "text-anchor": "middle" }),
    ],
  });
}

export function proveInstrument(opts: ProveOptions): SvgNode {
  return opts.report === null ? unsealed(opts) : sealed(opts, opts.report);
}
