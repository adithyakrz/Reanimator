/** Markdown rendering of an EquivalenceReport. The output always ends with the Disclaimer. */
import { DISCLAIMER } from "./report.js";
import type { EntryPointName, EntryPointResult, EquivalenceReport, PropertyResult } from "./report.js";

const ENTRY_POINTS: EntryPointName[] = ["cjs", "esm"];

function entryLabel(name: EntryPointName): string {
  return name === "cjs" ? "CJS" : "ESM";
}

function cell(text: string): string {
  return text.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

function propertyRows(p: PropertyResult): string[] {
  return ENTRY_POINTS.map((ep) => {
    const e: EntryPointResult = p.entryPoints[ep];
    return `| ${cell(p.name)} | ${entryLabel(ep)} | ${e.casesRun} | ${e.mismatches} | ${e.timeouts} | ${e.result} |`;
  });
}

function propertiesSection(report: EquivalenceReport): string[] {
  if (report.properties.length === 0) return [];
  return [
    "## Properties",
    "",
    "| Property | Entry point | Cases | Mismatches | Timeouts | Result |",
    "| --- | --- | --- | --- | --- | --- |",
    ...report.properties.flatMap(propertyRows),
    "",
  ];
}

function excludedSection(report: EquivalenceReport): string[] {
  if (report.excludedFunctions.length === 0) return [];
  return [
    "## Excluded functions",
    "",
    ...report.excludedFunctions.map((f) => `- \`${f.functionName}\`: ${f.reason}`),
    "",
    report.excludedNote || "The listed functions were excluded from the equivalence comparison.",
    "",
  ];
}

function warningsSection(report: EquivalenceReport): string[] {
  if (report.warnings.length === 0) return [];
  return ["## Warnings", "", ...report.warnings.map((w) => `- ${w}`), ""];
}

function stoppedLines(report: EquivalenceReport): string[] {
  if (report.stoppedAt === null) return [];
  return [`Stopped at step: ${report.stoppedAt.step}`, `Reason: ${report.stoppedAt.reason}`, ""];
}

export function toMarkdown(report: EquivalenceReport): string {
  const lines = [
    `# Equivalence report: ${report.package.name}@${report.package.version}`,
    "",
    `Verdict: **${report.verdict}**`,
    "",
    `Functions compared: ${report.functionsCompared} of ${report.functionsTotal}`,
    "",
    ...stoppedLines(report),
    `Seed: ${report.seed} (${report.seedSource})`,
    `Cases per property: ${report.casesPerProperty}`,
    `Generated at: ${report.generatedAt}`,
    "",
    ...propertiesSection(report),
    ...excludedSection(report),
    ...warningsSection(report),
    DISCLAIMER,
  ];
  return lines.join("\n") + "\n";
}
