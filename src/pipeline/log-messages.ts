import type { ModuleFormat } from "../analyzer/behavior-spec.js";
import type { PropertyResult, StepName, Verdict } from "../report/report.js";
import type { LogLevel } from "./events.js";

export const MAX_LOG_MESSAGE = 300;
const MAX_LISTED_NAMES = 10;

export interface LogMessage {
  level: LogLevel;
  message: string;
}

export function oneLine(text: string, max: number = MAX_LOG_MESSAGE): string {
  const flat = text.replace(/[\s\u0000-\u001f\u007f]+/g, " ").trim();
  const chars = Array.from(flat);
  if (chars.length <= max) return flat;
  return `${chars.slice(0, max - 1).join("")}…`;
}

function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

export function acquiredMessage(name: string, version: string): string {
  return oneLine(`Acquired ${name}@${version} from the npm registry.`);
}

export function exportsMessage(
  functionNames: readonly string[],
  moduleFormat: ModuleFormat,
): string {
  const total = functionNames.length;
  const head = `Found ${plural(total, "exported function")} (${moduleFormat})`;
  if (total === 0) return oneLine(`${head}.`);
  const listed = functionNames.slice(0, MAX_LISTED_NAMES).join(", ");
  const more = total > MAX_LISTED_NAMES ? `, ... and ${total - MAX_LISTED_NAMES} more` : "";
  return oneLine(`${head}: ${listed}${more}.`);
}

export function testsMessage(
  propertyCount: number,
  generatorCount: number,
  seed: number,
  runs: number,
): string {
  return oneLine(
    `Generated ${plural(propertyCount, "property test")} and ${plural(generatorCount, "input generator")} (seed ${seed}, ${runs} cases each).`,
  );
}

export function compileMessage(firstDiagnostic: string, count: number): string {
  return oneLine(
    `Generated tests do not compile (${plural(count, "diagnostic")}). First: ${firstDiagnostic}`,
  );
}

export function patchMessage(added: number, modified: number, removed: number): string {
  return oneLine(`Patched: ${added} files added, ${modified} modified, ${removed} removed.`);
}

export function packedMessage(file: string, bytes: number): string {
  return oneLine(`Packed the patched package as ${file} (${plural(bytes, "byte")}).`);
}

export function patchSkippedMessage(reason: string): string {
  return oneLine(`Patch not applied: ${reason}`);
}

export function excludedMessage(functionName: string, reason: string): string {
  return oneLine(`Excluded ${functionName} from the comparison: ${reason}`);
}

export function determinismMessage(functionsTotal: number, excludedCount: number): string {
  const deterministic = functionsTotal - excludedCount;
  return oneLine(
    `Original determinism check: ${deterministic} of ${functionsTotal} functions are deterministic.`,
  );
}

export function propertyMessage(property: PropertyResult): LogMessage {
  const { cjs, esm } = property.entryPoints;
  const triple = (e: { casesRun: number; mismatches: number; timeouts: number }): string =>
    `${e.casesRun}/${e.mismatches}/${e.timeouts}`;
  return {
    level: property.result === "pass" ? "info" : "error",
    message: oneLine(
      `${property.functionName}: ${plural(property.casesRun, "case")}, ${plural(property.mismatches, "mismatch", "mismatches")}, ${plural(property.timeouts, "timeout")} (CJS ${triple(cjs)}, ESM ${triple(esm)}).`,
    ),
  };
}

const VERDICT_LEVELS: Record<Verdict, LogLevel> = {
  pass: "info",
  inconclusive: "warn",
  fail: "error",
};

export function verdictMessage(
  verdict: Verdict,
  functionsCompared: number,
  functionsTotal: number,
): LogMessage {
  return {
    level: VERDICT_LEVELS[verdict],
    message: oneLine(
      `Verdict: ${verdict}. Functions compared: ${functionsCompared} of ${functionsTotal}.`,
    ),
  };
}

export function stopMessage(step: StepName, reason: string): string {
  return oneLine(`Stopped at ${step}: ${reason}`);
}
