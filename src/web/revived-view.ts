/** View model for the report page's "Revived package" section, built from the job's deliverable and report. */
import type { PatchSummary } from "../patcher/tree-diff.js";
import type { EquivalenceReport, PropertyResult } from "../report/report.js";
import type { DeliverableView } from "../server/api-types.js";
import { describeStop, plainTerms, STEP_LABEL } from "./view-models.js";

export type RevivedTone = "pass" | "fail" | "warn";

export interface RevivedDownload {
  label: string;
  href: string;
  file: string;
}

export type RevivedView =
  | {
      kind: "available";
      label: string;
      tone: RevivedTone;
      note: string | null;
      failures: string[];
      downloads: RevivedDownload[];
      installCommand: string | null;
      description: string;
      missing: string | null;
    }
  | { kind: "none"; message: string };

const ESM_ENTRY = "esm/index.mjs";
const MANIFEST = "package.json";
export const EVIDENCE_NOTE = "This is evidence from random testing, not formal proof.";

const withFullStop = (text: string): string => (/[.!?]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`);
const listed = (files: readonly string[]): string => files.join(", ");
const plural = (n: number, word: string, many = `${word}s`): string => `${n} ${n === 1 ? word : many}`;

export function describeChanges(summary: PatchSummary, typesCondition: boolean): string {
  const headline = summary.added.includes(ESM_ENTRY) && summary.modified.includes(MANIFEST);
  const added = headline ? summary.added.filter((f) => f !== ESM_ENTRY) : summary.added;
  const modified = headline ? summary.modified.filter((f) => f !== MANIFEST) : summary.modified;
  const sentences: string[] = [];
  if (headline) {
    sentences.push(`Added an ESM entry (${ESM_ENTRY}) and an exports map in ${MANIFEST} so the package works with both require() and import.`);
  }
  if (added.length > 0) sentences.push(`${headline ? "Also added" : "Added"}: ${listed(added)}.`);
  if (modified.length > 0) sentences.push(`Modified: ${listed(modified)}.`);
  if (summary.removed.length > 0) sentences.push(`Removed: ${listed(summary.removed)}.`);
  if (typesCondition) sentences.push("The exports map lists the package's existing type definitions first, under a types condition.");
  const sourceUntouched = summary.modified.every((f) => f === MANIFEST) && summary.removed.length === 0;
  if (sourceUntouched) sentences.push("No source code was modified.");
  return sentences.join(" ");
}

function failedEntryPoints(p: PropertyResult): string {
  const sides = [p.entryPoints.cjs.result === "fail" ? "CJS" : null, p.entryPoints.esm.result === "fail" ? "ESM" : null];
  return sides.filter((s) => s !== null).join(" and ") || "CJS and ESM";
}

export function failureLine(p: PropertyResult): string {
  const counts = [p.mismatches > 0 ? plural(p.mismatches, "mismatch", "mismatches") : null, p.timeouts > 0 ? plural(p.timeouts, "timeout") : null];
  const what = counts.filter((c) => c !== null).join(" and ") || "a failure";
  return `${p.functionName} differed through ${failedEntryPoints(p)}: ${what} in ${plural(p.casesRun, "case")}.`;
}

function verdictLabel(report: EquivalenceReport): { label: string; tone: RevivedTone; note: string | null; failures: string[] } {
  if (report.verdict === "pass" && report.functionsCompared >= 1) {
    return { label: "Patched, no differences found on the sampled inputs", tone: "pass", note: EVIDENCE_NOTE, failures: [] };
  }
  if (report.verdict === "fail") {
    const failures = report.properties.filter((p) => p.result === "fail").map(failureLine);
    const stop = report.stoppedAt ?? null;
    const note = stop === null ? null : `The comparison stopped at ${STEP_LABEL[stop.step]}: ${withFullStop(plainTerms(stop.reason))}`;
    return { label: "Patched, not verified equivalent", tone: "fail", note, failures };
  }
  return { label: "Patched, not verified (no function was compared)", tone: "warn", note: null, failures: [] };
}

function downloadsOf(d: DeliverableView): RevivedDownload[] {
  const out: RevivedDownload[] = [];
  if (d.tarball !== null && d.downloads.tarball !== null) {
    out.push({ label: "Download patched package (.tgz)", href: d.downloads.tarball, file: d.tarball.file });
  }
  if (d.diff !== null && d.downloads.diff !== null) {
    out.push({ label: "Download patch (.diff)", href: d.downloads.diff, file: d.diff.file });
  }
  return out;
}

export function noDeliverableMessage(report: EquivalenceReport): string {
  const stop = report.stoppedAt ?? null;
  if (stop === null) return "No patched package is available for this run.";
  const notice = describeStop(stop, report.package.name);
  if (notice.kind === "no-patch-applied") {
    return "No patched package: the package already provides both CommonJS and ESM entry points, so nothing was patched.";
  }
  if (stop.step === "patch" && /ESM-only/i.test(stop.reason)) {
    return "No patched package: the package is ESM-only; Reanimator only patches CommonJS-only packages.";
  }
  if (stop.step === "patch") return `No patched package: ${withFullStop(plainTerms(stop.reason))}`;
  if (stop.step === "prove") return "No patched package is available for this run.";
  return `No patched package: the run stopped at ${STEP_LABEL[stop.step]} before anything was patched. ${withFullStop(notice.message)}`;
}

export function revivedView(report: EquivalenceReport, deliverable: DeliverableView | null): RevivedView {
  if (deliverable === null) return { kind: "none", message: noDeliverableMessage(report) };
  return {
    kind: "available",
    ...verdictLabel(report),
    downloads: downloadsOf(deliverable),
    installCommand: deliverable.tarball === null ? null : `npm install ./${deliverable.tarball.file}`,
    description: describeChanges(deliverable.summary, deliverable.typesCondition),
    missing: deliverable.unavailableReason === undefined ? null : plainTerms(deliverable.unavailableReason),
  };
}
