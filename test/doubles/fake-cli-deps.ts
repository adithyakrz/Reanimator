import type { CliDeps, CliIo } from "../../src/cli/cli.js";
import type { ResurrectResult } from "../../src/pipeline/events.js";
import { buildReport, type EquivalenceReport, type Verdict } from "../../src/report/report.js";
import type { ScanResult } from "../../src/scanner/scanner.js";

export interface FakeCliDepsOptions {
  scan?: () => Promise<ScanResult>;
  resurrect?: () => Promise<ResurrectResult>;
}

export function fakeScanResult(flaggedCount: number): ScanResult {
  return {
    manifestPath: "package.json",
    scannedAt: "2024-06-07T00:00:00.000Z",
    stalenessThresholdDays: 730,
    dependencies: [],
    flaggedCount,
  };
}

export function fakeReport(verdict: Verdict): EquivalenceReport {
  const base = buildReport({
    package: { name: "fake", version: "1.0.0" },
    generatedAt: "2024-06-07T00:00:00.000Z",
    seed: 1,
    seedSource: "user",
    casesPerProperty: 1,
    functionsTotal: 1,
    functionsCompared: 1,
    properties: [],
    excludedFunctions: [],
  });
  return { ...base, verdict };
}

export function fakeResurrectResult(verdict: Verdict): ResurrectResult {
  return { report: fakeReport(verdict), jobDir: "job" };
}

export function fakeCliDeps(options: FakeCliDepsOptions = {}): CliDeps {
  return {
    runResurrection: options.resurrect ?? (() => Promise.reject(new Error("pipeline must not run"))),
    scanner: { scan: options.scan ?? (() => Promise.reject(new Error("scanner must not run"))) },
  };
}

export function captureIo(): { out: string[]; err: string[]; io: CliIo } {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, io: { stdout: (t) => void out.push(t), stderr: (t) => void err.push(t) } };
}
