/**
 * CLI driver. Output streams and the pipeline entry point are injected so the CLI is testable
 * without a process, a network or a Sandbox. It calls only the pipeline, never a step module.
 */
import { helpText, parseCliArgs, type ParsedCommand } from "./args.js";
import { EXIT_INTERNAL, EXIT_OK, EXIT_USAGE, exitCodeForVerdict, type ExitCode } from "./exit-codes.js";
import type { JobEvent, ResurrectOptions, ResurrectResult } from "../pipeline/events.js";
import { toJson } from "../report/report.js";
import type { EquivalenceReport } from "../report/report.js";

export const SANDBOX_WARNING =
  "The Sandbox is not a security boundary. Run Reanimator on untrusted packages only inside a disposable environment such as a container or a virtual machine.";

export const DEFAULT_OUT_DIR = "reanimator-out";

export interface CliDeps {
  runResurrection: (options: ResurrectOptions) => Promise<ResurrectResult>;
  /** Output directory used when --out is absent. */
  defaultOutDir?: string;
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

export function humanSummary(report: EquivalenceReport, jobDir: string): string {
  const lines = [
    `Package: ${report.package.name}@${report.package.version}`,
    `Verdict: ${report.verdict}`,
    `Functions compared: ${report.functionsCompared} of ${report.functionsTotal}`,
    `Seed: ${report.seed} (${report.seedSource})`,
    `Cases per property: ${report.casesPerProperty}`,
  ];
  if (report.stoppedAt !== null) lines.push(`Stopped at ${report.stoppedAt.step}: ${report.stoppedAt.reason}`);
  for (const w of report.warnings) lines.push(`Warning: ${w}`);
  lines.push(`Reports written to: ${jobDir}`, report.disclaimer);
  return lines.join("\n");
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
  const { report, jobDir } = await deps.runResurrection(options);
  if (cmd.json) io.stdout(`${toJson(report)}\n`);
  else line(io.stdout, humanSummary(report, jobDir));
  return exitCodeForVerdict(report.verdict);
}

/** Runs the CLI and returns the exit code. Never throws. */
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
        // Stub until task 15.1.
        line(io.stderr, "The scan command is not implemented yet.");
        return EXIT_INTERNAL;
      case "resurrect":
        return await resurrect(cmd, deps, io);
    }
  } catch (e) {
    line(io.stderr, `Internal error: ${e instanceof Error ? e.message : String(e)}`);
    return EXIT_INTERNAL;
  }
}
