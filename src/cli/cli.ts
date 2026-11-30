/**
 * CLI driver. Output streams, the pipeline entry point and the Scanner are injected so the CLI is
 * testable without a process, a network or a Sandbox. It calls only those, never a step module.
 */
import { helpText, parseCliArgs, type ParsedCommand } from "./args.js";
import { EXIT_INTERNAL, EXIT_OK, EXIT_USAGE, exitCodeForScan, exitCodeForVerdict, type ExitCode } from "./exit-codes.js";
import type { Deliverable, JobEvent, ResurrectOptions, ResurrectResult } from "../pipeline/events.js";
import { startServer as realStartServer, type DashboardServer, type ServerOptions } from "../server/server.js";
import { ManifestError } from "../scanner/manifest.js";
import type { ScanResult, Scanner } from "../scanner/scanner.js";
import { toJson } from "../report/report.js";
import type { EquivalenceReport } from "../report/report.js";

export const SANDBOX_WARNING =
  "The Sandbox is not a security boundary. Run Reanimator on untrusted packages only inside a disposable environment such as a container or a virtual machine.";

export const DEFAULT_OUT_DIR = "reanimator-out";
const DEFAULT_WEB_ROOT = "web";

export interface CliDeps {
  runResurrection: (options: ResurrectOptions) => Promise<ResurrectResult>;
  defaultOutDir?: string;
  scanner: Scanner;
  startServer?: (options: ServerOptions) => Promise<DashboardServer>;
  webRoot?: string;
}

export interface CliIo {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
}

function line(write: (text: string) => void, text: string): void {
  write(text.endsWith("\n") ? text : `${text}\n`);
}

function progressLine(e: JobEvent): string | undefined {
  if (e.type === "step") {
    return `[${e.step}] ${e.status}${e.reason !== undefined ? `: ${e.reason}` : ""}`;
  }
  if (e.type === "error") return `error: ${e.message}`;
  return undefined;
}

const quoteIfSpaced = (p: string): string => (/\s/.test(p) ? `"${p}"` : p);

export function deliverableLines(report: EquivalenceReport, deliverable: Deliverable | null | undefined): string[] {
  const tarball = deliverable?.tarball;
  if (tarball === null || tarball === undefined) return [];
  const status = report.verdict === "pass" ? "" : " (not verified equivalent)";
  return [`Patched package: ${tarball.path}${status}`, `Install it with: npm install ${quoteIfSpaced(tarball.path)}`];
}

export function calledWithNewLine(report: EquivalenceReport): string[] {
  const count = report.callStyles?.construct.length ?? 0;
  if (count === 0) return [];
  return [`Called with new: ${count} constructor${count === 1 ? "" : "s"}`];
}

export function humanSummary(report: EquivalenceReport, jobDir: string, deliverable?: Deliverable | null): string {
  const lines = [
    `Package: ${report.package.name}@${report.package.version}`,
    `Verdict: ${report.verdict}`,
    `Functions compared: ${report.functionsCompared} of ${report.functionsTotal}`,
    ...calledWithNewLine(report),
    `Seed: ${report.seed} (${report.seedSource})`,
    `Cases per property: ${report.casesPerProperty}`,
  ];
  if (report.stoppedAt !== null) lines.push(`Stopped at ${report.stoppedAt.step}: ${report.stoppedAt.reason}`);
  for (const w of report.warnings) lines.push(`Warning: ${w}`);
  lines.push(`Reports written to: ${jobDir}`, ...deliverableLines(report, deliverable), report.disclaimer);
  return lines.join("\n");
}

export function scanSummary(result: ScanResult): string {
  const lines = [
    `Manifest: ${result.manifestPath}`,
    `Staleness threshold: ${result.stalenessThresholdDays} days`,
    `Dependencies scanned: ${result.dependencies.length}`,
    `Flagged: ${result.flaggedCount}`,
  ];
  for (const d of result.dependencies) {
    const version = d.resolvedVersion ?? "unknown version";
    const detail = d.status === "unknown" ? ` (${d.unknownReason ?? "unknown"})` : d.reasons.length > 0 ? ` (${d.reasons.join(", ")})` : "";
    lines.push(`  ${d.name}@${version}: ${d.status}${detail}${d.lastPublish !== null ? `, last published ${d.lastPublish}` : ""}`);
  }
  return lines.join("\n");
}

function manifestExitCode(e: ManifestError): ExitCode {
  return e.kind === "unsupported-name" ? EXIT_USAGE : EXIT_INTERNAL;
}

async function scan(cmd: Extract<ParsedCommand, { command: "scan" }>, deps: CliDeps, io: CliIo): Promise<ExitCode> {
  try {
    const result = await deps.scanner.scan(
      { kind: "path", path: cmd.manifest },
      cmd.threshold !== undefined ? { stalenessThresholdDays: cmd.threshold } : {},
    );
    if (cmd.json) io.stdout(`${JSON.stringify(result, null, 2)}\n`);
    else line(io.stdout, scanSummary(result));
    return exitCodeForScan(result);
  } catch (e) {
    if (e instanceof ManifestError) {
      line(io.stderr, e.message);
      return manifestExitCode(e);
    }
    throw e;
  }
}

async function resurrect(
  cmd: Extract<ParsedCommand, { command: "resurrect" }>,
  deps: CliDeps,
  io: CliIo,
): Promise<ExitCode> {
  line(io.stderr, SANDBOX_WARNING);
  const options: ResurrectOptions = {
    packageSpec: cmd.packageSpec,
    outDir: cmd.out ?? deps.defaultOutDir ?? DEFAULT_OUT_DIR,
    ...(cmd.seed !== undefined ? { seed: cmd.seed } : {}),
    ...(cmd.runs !== undefined ? { runs: cmd.runs } : {}),
    onEvent: (e) => {
      const text = progressLine(e);
      if (text !== undefined) line(io.stderr, text);
    },
  };
  const { report, jobDir, deliverable } = await deps.runResurrection(options);
  if (cmd.json) io.stdout(`${toJson(report)}\n`);
  else line(io.stdout, humanSummary(report, jobDir, deliverable));
  return exitCodeForVerdict(report.verdict);
}

async function serve(cmd: Extract<ParsedCommand, { command: "serve" }>, deps: CliDeps, io: CliIo): Promise<ExitCode> {
  line(io.stderr, SANDBOX_WARNING);
  const start = deps.startServer ?? realStartServer;
  const server = await start({
    port: cmd.port,
    scanner: deps.scanner,
    resurrect: deps.runResurrection,
    webRoot: deps.webRoot ?? DEFAULT_WEB_ROOT,
    outDir: deps.defaultOutDir ?? DEFAULT_OUT_DIR,
  });
  line(io.stdout, `Dashboard listening on http://127.0.0.1:${server.port}`);
  return EXIT_OK;
}

export async function runCli(argv: string[], deps: CliDeps, io: CliIo): Promise<ExitCode> {
  try {
    const parsed = parseCliArgs(argv);
    if (!parsed.ok) {
      line(io.stderr, parsed.error.message);
      line(io.stderr, parsed.error.usage);
      return EXIT_USAGE;
    }
    const cmd = parsed.value;
    switch (cmd.command) {
      case "help":
        line(io.stdout, helpText(cmd.topic));
        return EXIT_OK;
      case "scan":
        return await scan(cmd, deps, io);
      case "resurrect":
        return await resurrect(cmd, deps, io);
      case "serve":
        return await serve(cmd, deps, io);
    }
  } catch (e) {
    line(io.stderr, `Internal error: ${e instanceof Error ? e.message : String(e)}`);
    return EXIT_INTERNAL;
  }
}
