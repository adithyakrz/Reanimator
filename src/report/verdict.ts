/** Verdict derivation. The verdict is always computed, never set independently. */
import type { EntryPointResult, EquivalenceReport, Verdict } from "./report.js";

function entryPointFailed(e: EntryPointResult): boolean {
  return e.mismatches > 0 || e.timeouts > 0;
}

/**
 * Rules in order: `fail` when the job stopped or any entry point has a Mismatch or Timeout_Case,
 * `inconclusive` when no function was compared, otherwise `pass`.
 */
export function computeVerdict(
  r: Pick<EquivalenceReport, "stoppedAt" | "properties" | "functionsCompared">,
): Verdict {
  if (r.stoppedAt !== null) return "fail";
  const anyFailure = r.properties.some(
    (p) => entryPointFailed(p.entryPoints.cjs) || entryPointFailed(p.entryPoints.esm),
  );
  if (anyFailure) return "fail";
  if (r.functionsCompared === 0) return "inconclusive";
  return "pass";
}
