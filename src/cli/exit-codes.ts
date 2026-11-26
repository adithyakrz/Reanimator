export const EXIT_OK = 0;
export const EXIT_FAILED = 1;
export const EXIT_USAGE = 2;
export const EXIT_INTERNAL = 3;

export type ExitCode = 0 | 1 | 2 | 3;

export type VerdictName = "pass" | "fail" | "inconclusive";

export interface ScanOutcome {
  flaggedCount: number;
}

export function exitCodeForScan(result: ScanOutcome): 0 | 1 {
  return result.flaggedCount > 0 ? 1 : 0;
}

export function exitCodeForVerdict(verdict: VerdictName): 0 | 1 {
  return verdict === "pass" ? 0 : 1;
}
