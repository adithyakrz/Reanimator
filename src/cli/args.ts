import { parseArgs } from "node:util";
import { parsePackageSpec, UnsupportedSourceError } from "../pipeline/pipeline.js";

export const DEFAULT_THRESHOLD_DAYS = 730;

export type HelpTopic = "main" | "scan" | "resurrect" | "serve";
export const DEFAULT_PORT = 7777;

export type ParsedCommand =
  | { command: "help"; topic: HelpTopic }
  | { command: "scan"; manifest: string; threshold?: number; json: boolean }
  | { command: "resurrect"; packageSpec: string; seed?: number; runs?: number; out?: string; json: boolean }
  | { command: "serve"; port: number };

export interface UsageError {
  message: string;
  usage: string;
}

export type ParseResult = { ok: true; value: ParsedCommand } | { ok: false; error: UsageError };

export const MAIN_USAGE = [
  "Usage:",
  "  reanimator scan <manifest> [--threshold <days>] [--json]",
  "  reanimator resurrect <package[@version]> [--seed <n>] [--runs <n>] [--out <dir>] [--json]",
  "  reanimator serve [--port <n>]",
  "  reanimator --help",
  "",
  "Run `reanimator <command> --help` for details on a command.",
].join("\n");

export const SCAN_USAGE = [
  "Usage: reanimator scan <manifest> [--threshold <days>] [--json]",
  "",
  "Scans a package.json or package-lock.json for deprecated or stale dependencies.",
  "",
  "Options:",
  `  --threshold <days>  Staleness threshold in days, a positive integer (default ${DEFAULT_THRESHOLD_DAYS})`,
  "  --json              Print the scan result as one JSON document on standard output",
  "  --help              Show this help",
].join("\n");

export const RESURRECT_USAGE = [
  "Usage: reanimator resurrect <package[@version]> [--seed <n>] [--runs <n>] [--out <dir>] [--json]",
  "",
  "Runs Analyze, Test, Patch, Prove on an npm package. Only npm packages are supported.",
  "Random testing is evidence of equivalence, not formal proof.",
  "",
  "Options:",
  "  --seed <n>   Integer seed for reproducible inputs (default: chosen at random and recorded)",
  "  --runs <n>   Cases per property, a positive integer (default 100)",
  "  --out <dir>  Output directory for the job",
  "  --json       Print the equivalence report as one JSON document on standard output",
  "  --help       Show this help",
].join("\n");

export const SERVE_USAGE = [
  "Usage: reanimator serve [--port <n>]",
  "",
  "Starts the local Dashboard server on 127.0.0.1 and prints its address.",
  "",
  "Options:",
  `  --port <n>  Port to listen on, an integer from 0 to 65535 (default ${DEFAULT_PORT}; 0 picks a free port)`,
  "  --help      Show this help",
].join("\n");

function usageFor(command: string | undefined): string {
  if (command === "scan") return SCAN_USAGE;
  if (command === "resurrect") return RESURRECT_USAGE;
  if (command === "serve") return SERVE_USAGE;
  return MAIN_USAGE;
}

function fail(message: string, command?: string): ParseResult {
  return { ok: false, error: { message, usage: usageFor(command) } };
}

export function parsePositiveInt(text: string): number | undefined {
  if (!/^\d+$/.test(text)) return undefined;
  const n = Number(text);
  return Number.isSafeInteger(n) && n > 0 ? n : undefined;
}

export function parseInteger(text: string): number | undefined {
  if (!/^-?\d+$/.test(text)) return undefined;
  const n = Number(text);
  return Number.isSafeInteger(n) ? n : undefined;
}

const NON_NPM_PREFIX = /^(?:git(?:\+[a-z]+)?|github|gitlab|bitbucket|file|https?|ssh):/i;

export function validatePackageArg(input: string): string | undefined {
  if (NON_NPM_PREFIX.test(input)) return `Unsupported package source "${input}": only npm is supported in this version.`;
  try {
    parsePackageSpec(input);
    return undefined;
  } catch (error) {
    if (error instanceof UnsupportedSourceError) return error.message;
    throw error;
  }
}

const OPTIONS = {
  seed: { type: "string" },
  runs: { type: "string" },
  out: { type: "string" },
  json: { type: "boolean" },
  threshold: { type: "string" },
  port: { type: "string" },
  help: { type: "boolean" },
} as const;

function allowedOptions(command: string): string[] {
  if (command === "scan") return ["threshold", "json", "help"];
  if (command === "serve") return ["port", "help"];
  return ["seed", "runs", "out", "json", "help"];
}

export function parseCliArgs(argv: string[]): ParseResult {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true, strict: true });
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error), argv.find((a) => a === "scan" || a === "resurrect" || a === "serve"));
  }
  const { values, positionals } = parsed;
  const [command, ...rest] = positionals;

  if (command === undefined) {
    if (values.help === true) return { ok: true, value: { command: "help", topic: "main" } };
    return fail("Missing command.");
  }
  if (command !== "scan" && command !== "resurrect" && command !== "serve") {
    if (values.help === true) return { ok: true, value: { command: "help", topic: "main" } };
    return fail(`Unknown command "${command}".`);
  }
  if (values.help === true) return { ok: true, value: { command: "help", topic: command } };

  for (const name of Object.keys(values)) {
    if (!allowedOptions(command).includes(name)) return fail(`Option --${name} is not valid for "${command}".`, command);
  }
  if (command === "serve") return parseServe(values.port, rest);
  if (rest.length !== 1) {
    const what = command === "scan" ? "manifest path" : "package";
    return fail(rest.length === 0 ? `Missing ${what}.` : `Unexpected extra argument "${rest[1]}".`, command);
  }
  const target = rest[0] as string;
  const json = values.json === true;

  const threshold = optionalNumber(values.threshold, "--threshold", parsePositiveInt, "a positive integer");
  const runs = optionalNumber(values.runs, "--runs", parsePositiveInt, "a positive integer");
  const seed = optionalNumber(values.seed, "--seed", parseInteger, "an integer");
  for (const r of [threshold, runs, seed]) if (typeof r === "string") return fail(r, command);

  if (command === "scan") {
    return { ok: true, value: { command: "scan", manifest: target, ...(typeof threshold === "number" ? { threshold } : {}), json } };
  }
  const sourceError = validatePackageArg(target);
  if (sourceError !== undefined) return fail(sourceError, command);
  return {
    ok: true,
    value: {
      command: "resurrect",
      packageSpec: target,
      ...(typeof seed === "number" ? { seed } : {}),
      ...(typeof runs === "number" ? { runs } : {}),
      ...(values.out !== undefined ? { out: values.out } : {}),
      json,
    },
  };
}

function parseServe(rawPort: string | undefined, rest: string[]): ParseResult {
  if (rest.length > 0) return fail(`Unexpected extra argument "${rest[0]}".`, "serve");
  if (rawPort === undefined) return { ok: true, value: { command: "serve", port: DEFAULT_PORT } };
  const port = parseInteger(rawPort);
  if (port === undefined || port < 0 || port > 65535) {
    return fail(`--port must be an integer from 0 to 65535, got "${rawPort}".`, "serve");
  }
  return { ok: true, value: { command: "serve", port } };
}

function optionalNumber(
  raw: string | undefined,
  flag: string,
  parse: (text: string) => number | undefined,
  expected: string,
): number | string | undefined {
  if (raw === undefined) return undefined;
  return parse(raw) ?? `${flag} must be ${expected}, got "${raw}".`;
}

export function helpText(topic: HelpTopic): string {
  return usageFor(topic);
}
