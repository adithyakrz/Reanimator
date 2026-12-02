/** Prove: the certificate of equivalence. Its fields are plain HTML text; the seal and the engraved frame are SVG. */
import type { SvgNode } from "../components.js";
import type { StepStatus } from "../../pipeline/events.js";
import type { EquivalenceReport } from "../../report/report.js";
import type { DisplayVerdict, ReportView } from "../view-models.js";
import { apparatusCause, displayVerdict, fullTimestamp, NO_VERDICT_TEXT, reportView } from "../view-models.js";
import { path, skull } from "./ornaments.js";
import { decorative } from "./shared.js";

export type HashState =
  | { kind: "computing" }
  | { kind: "ready"; hex: string }
  | { kind: "unavailable" };

export const CERT_TITLE = "Certificate of equivalence";
export const HASH_LABEL = "SHA-256 of report.json (the downloaded file)";
export const HASH_NOT_SIGNATURE = "A hash of the report. It is not a digital signature.";
export const HASH_COMPUTING = "Computing hash...";
export const HASH_UNAVAILABLE = "Hash unavailable in this browser.";
export const NOT_SEALED = "Not sealed yet";
export const PENDING = "Pending";
export const AWAITING_PROVE = "Awaiting Prove";

export type SealTone = "pass" | "fail" | "inconclusive" | "neutral" | "draft";

export interface CertField {
  key: "package" | "verdict" | "coverage" | "seed" | "cases" | "generated" | "stopped" | "hash";
  label: string;
  value: string;
  pending: boolean;
  mono?: boolean;
  /** Machine-readable time for a <time> element. */
  datetime?: string;
  tone?: SealTone;
}

export interface CertificateView {
  sealed: boolean;
  verdict: ReportView["verdictText"] | null;
  status: string | null;
  fields: CertField[];
  seal: { tone: SealTone; lines: string[] };
  disclaimer: string | null;
  /** Null on a draft, which has no report to hash. */
  hash: HashState | null;
}

export interface CertificateInput {
  report: EquivalenceReport | null;
  hash: HashState;
  /** The package spec from the job snapshot, shown on the draft. */
  packageSpec: string;
  proveStatus: StepStatus;
  runFailed: boolean;
  /** The report page states the Disclaimer once, in its verdict banner, so it leaves it off the certificate. */
  showDisclaimer?: boolean;
}

const TONE: Record<DisplayVerdict, SealTone> = { pass: "pass", fail: "fail", inconclusive: "inconclusive", "no-patch": "neutral" };
const NO_PATCH_SEAL = ["NO PATCH", "NEEDED"];

export function hashText(hash: HashState): string {
  if (hash.kind === "computing") return HASH_COMPUTING;
  if (hash.kind === "unavailable") return HASH_UNAVAILABLE;
  return hash.hex;
}

function draftStatus(input: CertificateInput): string {
  if (input.runFailed) return "Not sealed: the run failed before a report was written.";
  if (input.proveStatus === "running") return `${NOT_SEALED}. Prove is running.`;
  return `${NOT_SEALED}. Fills in when Prove finishes.`;
}

function draft(input: CertificateInput): CertificateView {
  const empty = input.runFailed ? NO_VERDICT_TEXT.error : PENDING;
  const blank = (key: CertField["key"], label: string): CertField => ({ key, label, value: empty, pending: true });
  return {
    sealed: false,
    verdict: null,
    status: draftStatus(input),
    fields: [
      { key: "package", label: "Package", value: input.packageSpec, pending: false, mono: true },
      blank("verdict", "Verdict"),
      blank("coverage", "Functions compared"),
      blank("seed", "Seed"),
      blank("cases", "Cases per property"),
      blank("generated", "Generated"),
      blank("hash", "Report hash"),
    ],
    seal: { tone: "draft", lines: input.runFailed ? ["Not", "sealed"] : AWAITING_PROVE.split(" ") },
    disclaimer: null,
    hash: null,
  };
}

function sealed(input: CertificateInput, report: EquivalenceReport): CertificateView {
  const view = reportView(report);
  const shown = displayVerdict(report);
  const tone = TONE[shown];
  const stopped: CertField[] =
    report.stoppedAt === null || report.stoppedAt === undefined
      ? []
      : [{ key: "stopped", label: "Stopped", value: apparatusCause(report), pending: false }];
  return {
    sealed: true,
    verdict: view.verdictText,
    status: null,
    fields: [
      { key: "package", label: "Package", value: `${report.package.name}@${report.package.version}`, pending: false, mono: true },
      { key: "verdict", label: shown === "no-patch" ? "Result" : "Verdict", value: view.verdictText, pending: false, tone },
      { key: "coverage", label: "Functions compared", value: `${report.functionsCompared} of ${report.functionsTotal}`, pending: false },
      { key: "seed", label: "Seed", value: `${report.seed} (${report.seedSource})`, pending: false, mono: true },
      { key: "cases", label: "Cases per property", value: String(report.casesPerProperty), pending: false },
      { key: "generated", label: "Generated", value: fullTimestamp(report.generatedAt), pending: false, datetime: report.generatedAt },
      ...stopped,
      { key: "hash", label: "Report hash", value: hashText(input.hash), pending: input.hash.kind !== "ready", mono: input.hash.kind === "ready" },
    ],
    seal: { tone, lines: shown === "no-patch" ? NO_PATCH_SEAL : [view.verdictText] },
    disclaimer: input.showDisclaimer === false ? null : report.disclaimer,
    hash: input.hash,
  };
}

export function certificateView(input: CertificateInput): CertificateView {
  return input.report === null ? draft(input) : sealed(input, input.report);
}

const SEAL_C = 60;

function polar(radius: number, deg: number): string {
  const rad = (deg * Math.PI) / 180;
  return `${(SEAL_C + radius * Math.sin(rad)).toFixed(2)} ${(SEAL_C - radius * Math.cos(rad)).toFixed(2)}`;
}

function waxEdge(lobes: number): string {
  const step = 360 / lobes;
  const parts = Array.from({ length: lobes }, (_, i) => `Q${polar(60, i * step + step / 2)} ${polar(53, (i + 1) * step)}`);
  return `M${polar(53, 0)} ${parts.join(" ")} Z`;
}

function sealTicks(): string {
  return Array.from({ length: 36 }, (_, i) => `M${polar(41, i * 10)} L${polar(45, i * 10)}`).join(" ");
}

function circle(radius: number): string {
  return `M${SEAL_C - radius} ${SEAL_C} a${radius} ${radius} 0 1 0 ${radius * 2} 0 a${radius} ${radius} 0 1 0 ${-radius * 2} 0`;
}

function sealMark(tone: SealTone): SvgNode[] {
  if (tone === "pass") return [path("M50 38 l7 7 l14 -15", "seal-mark")];
  if (tone === "fail") return [skull(49, 22, 0.92, "seal-skull")];
  if (tone === "inconclusive") return [path("M46 36 H74 M52 42 H68", "seal-mark")];
  return [];
}

function sealWords(tone: SealTone, lines: string[]): SvgNode[] {
  const long = tone === "neutral" || lines.some((line) => line.length > 8);
  const top = tone === "draft" || tone === "neutral" ? 57 : 77;
  return lines.map((text, i): SvgNode => ({
    tag: "text",
    attrs: { x: SEAL_C, y: top + i * 15, class: `seal-word${long ? " seal-word-long" : ""}`, "text-anchor": "middle" },
    text,
  }));
}

/** The wax seal. It is decorative: the Verdict field carries the same word as text. */
export function certificateSeal(seal: CertificateView["seal"]): SvgNode {
  const art: SvgNode[] =
    seal.tone === "draft"
      ? [path(circle(53), "seal-outline"), path(circle(43), "seal-outline seal-outline-inner")]
      : [path(waxEdge(20), "seal-wax"), path(circle(47), "seal-ring"), path(circle(37.5), "seal-ring seal-ring-inner"), path(sealTicks(), "seal-ring")];
  return {
    tag: "svg",
    attrs: {
      viewBox: "0 0 120 120",
      width: 120,
      height: 120,
      class: `cert-seal seal-${seal.tone}`,
      "data-tone": seal.tone,
      "aria-hidden": "true",
      focusable: "false",
    },
    children: [...art, ...sealMark(seal.tone), ...sealWords(seal.tone, seal.lines)],
  };
}

const CORNER_PATH = "M2 30 V10 Q2 2 10 2 H30 M10 16 L16 10 L22 16 L16 22 Z M2 36 V40 M36 2 H40";

export type CertCorner = "tl" | "tr" | "bl" | "br";

/** One engraved corner of the certificate's double border; CSS mirrors it into the four corners. */
export function certificateCorner(position: CertCorner): SvgNode {
  return {
    tag: "svg",
    attrs: { viewBox: "0 0 42 42", width: 42, height: 42, class: `cert-corner cert-corner-${position}`, "aria-hidden": "true", focusable: "false" },
    children: [path(CORNER_PATH, "cert-ornament")],
  };
}

/** One rule of the double border, stretched to the certificate by CSS. */
export function certificateRule(inner: boolean): SvgNode {
  return {
    tag: "svg",
    attrs: { class: `cert-rule${inner ? " cert-rule-inner" : ""}`, "aria-hidden": "true", focusable: "false" },
    children: [decorative({ tag: "rect", attrs: { x: 0, y: 0, width: "100%", height: "100%", class: "cert-border" } })],
  };
}
