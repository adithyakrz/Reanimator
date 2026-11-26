/** CLI exit codes and the pure mappings from results to codes. */

export const EXIT_OK = 0;
export const EXIT_FAILED = 1;
export const EXIT_USAGE = 2;
export const EXIT_INTERNAL = 3;

export type ExitCode = 0 | 1 | 2 | 3;

export type VerdictName = "pass" | "fail" | "inconclusive";

/** Only the field the exit code depends on; the full ScanResult satisfies this. */
export interface ScanOutcome {
  flaggedCount: number;
}

/** 0 when no package is flagged (unknown-status packages are not flagged), otherwise 1. */
export function exitCodeForScan(result: ScanOutcome): 0 | 1 {
  return result.flaggedCount > 0 ? 1 : 0;
}

/** Only `pass` exits 0; `fail` and `inconclusive` exit 1. */
export function exitCodeForVerdict(verdict: VerdictName): 0 | 1 {
  return verdict === "pass" ? 0 : 1;
}
