/**
 * Sandbox: runs package code in child processes with time and output limits.
 *
 * NOT A SECURITY BOUNDARY. Child processes share the host's filesystem, network and environment.
 * The Sandbox only guarantees: code runs in a separate process, each call has a time limit, the batch has
 * an overall time limit, captured output is capped, and a misbehaving child never takes down the host.
 * Run Reanimator on untrusted packages only inside a disposable environment (container or VM).
 */
import { fork, spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { CappedCollector } from "./capped-collector.js";
import type { Wire } from "../wire/codec.js";

export interface SandboxLimits {
  overallTimeoutMs: number;
  perCallTimeoutMs: number;
  outputCapBytes: number;
}

export const DEFAULT_LIMITS: SandboxLimits = {
  overallTimeoutMs: 30_000,
  perCallTimeoutMs: 5_000,
  outputCapBytes: 1_048_576,
};

export type ModuleTarget = { kind: "cjs"; entryPath: string } | { kind: "esm"; entryPath: string };

export type CallOutcome =
  | { kind: "return"; value: Wire }
  | { kind: "throw"; name: string; message: string }
  | { kind: "timeout"; reason: "per-call" | "overall" }
  | { kind: "crash"; exitCode: number | null; signal: string | null }
  | { kind: "load-error"; message: string };

export interface SandboxRunResult {
  outcomes: CallOutcome[];
  stdout: string;
  stderr: string;
  outputTruncated: boolean;
  terminatedBy: "completed" | "overall-timeout";
}

/** `construct` calls the export with `new`; `call` calls it with the exports object as `this`. */
export type CallStyle = "call" | "construct";

export interface ExportListing {
  names: string[];
  functionNames: string[];
  hasDefault: boolean;
  defaultIsFunction: boolean;
  /** Per function name (and `default` when it is a function). Listings without it mean every function is `call`. */
  callStyles?: Record<string, CallStyle>;
}

export interface NpmResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  terminatedBy: "completed" | "overall-timeout";
}

export interface Sandbox {
  runCalls(
    target: ModuleTarget,
    fnName: string,
    inputs: Wire[][],
    limits?: Partial<SandboxLimits>,
    callStyle?: CallStyle,
  ): Promise<SandboxRunResult>;
  listExports(target: ModuleTarget, limits?: Partial<SandboxLimits>): Promise<ExportListing>;
  runNpm(args: string[], cwd: string, limits?: Partial<SandboxLimits>): Promise<NpmResult>;
}

export function buildInstallArgs(name: string, version: string): string[] {
  return ["install", "--ignore-scripts", "--omit=dev", "--no-audit", "--no-fund", `${name}@${version}`];
}

const RUNNER_PATH = path.join(__dirname, "runner.cjs");
/** Children without an IPC channel (npm) only need their stdio; 'close' normally comes first. */
const EXIT_GRACE_MS = 200;
export const IPC_DRAIN_FALLBACK_MS = 5_000;
const FINISH_GRACE_MS = 1_000;
/** Extra time for the first call after a spawn, covering child startup and module load. */
const STARTUP_GRACE_MS = 5_000;

type Exit = { code: number | null; signal: string | null };
type RunnerRequest = {
  mode: "calls" | "list";
  target: ModuleTarget;
  fn: string;
  inputs: Wire[][];
  startIndex: number;
  callStyle?: CallStyle;
};
type RunnerMessage = {
  type: string;
  i?: number;
  outcome?: CallOutcome;
  message?: string;
  code?: string;
  stack?: string;
  listing?: ExportListing;
};

/** Package code could not be loaded in the child process. The package is at fault, not Reanimator. */
export class SandboxLoadError extends Error {
  constructor(
    message: string,
    public readonly code?: string,
    public readonly childStack?: string,
    public readonly stderr: string = "",
  ) {
    super(message);
    this.name = "SandboxLoadError";
  }
}

interface Collectors {
  out: CappedCollector;
  err: CappedCollector;
}

interface Spawned {
  child: ChildProcess;
  closed: Promise<Exit>;
}

function newCollectors(limits: SandboxLimits): Collectors {
  return { out: new CappedCollector(limits.outputCapBytes), err: new CappedCollector(limits.outputCapBytes) };
}

/**
 * Resolves once the child has exited and its IPC channel has disconnected. Node emits 'disconnect' only after every
 * message read from the channel, so results the child sent before exiting are never lost. The 'exit' event can arrive
 * well before the host has read the channel; a host that resolved on a short timer after 'exit' recorded unsent
 * cases as crashes whenever its event loop was busy. The fallback covers a channel kept open by a grandchild process,
 * and defers to setImmediate so data waiting on the channel is read first.
 */
export function watchClose(child: ChildProcess): Promise<Exit> {
  return new Promise((resolve) => {
    const ipc = child.connected === true;
    let exit: Exit | undefined;
    let exited = false;
    let disconnected = false;
    let activity = 0;
    let fallback: NodeJS.Timeout | undefined;
    const done = () => {
      clearTimeout(fallback);
      resolve(exit ?? { code: null, signal: null });
    };
    // Counts idle time on the channel, not time since exit: a busy host can take many seconds to read results that
    // are still arriving. The check runs in setImmediate so the poll phase reads any waiting data first.
    const armFallback = () => {
      clearTimeout(fallback);
      fallback = setTimeout(() => {
        const seen = activity;
        setImmediate(() => (activity === seen ? done() : armFallback()));
      }, IPC_DRAIN_FALLBACK_MS);
      fallback.unref();
    };
    child.on("message", () => {
      activity++;
      if (exited && !disconnected) armFallback();
    });
    child.once("error", () => {
      exit ??= { code: null, signal: null };
      done();
    });
    child.once("disconnect", () => {
      disconnected = true;
      if (exited) done();
    });
    child.once("exit", (code, signal) => {
      exit = { code, signal };
      exited = true;
      if (!ipc) {
        setTimeout(done, EXIT_GRACE_MS).unref();
        return;
      }
      if (disconnected) done();
      else armFallback();
    });
    child.once("close", done);
  });
}

async function withTempCwd<T>(run: (cwd: string) => Promise<T>): Promise<T> {
  const cwd = await mkdtemp(path.join(os.tmpdir(), "reanimator-run-"));
  try {
    return await run(cwd);
  } finally {
    await rm(cwd, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => undefined);
  }
}

function spawnRunner(
  cwd: string,
  request: RunnerRequest,
  onMessage: (m: RunnerMessage) => void,
  collectors: Collectors,
): Spawned {
  // Package code receives random strings as paths; a throwaway cwd keeps relative writes out of the project.
  const absolute = { ...request.target, entryPath: path.resolve(request.target.entryPath) } as ModuleTarget;
  const child = fork(RUNNER_PATH, [], { silent: true, cwd });
  child.stdout?.on("data", (c: Buffer) => collectors.out.push(c));
  child.stderr?.on("data", (c: Buffer) => collectors.err.push(c));
  child.on("message", (m) => onMessage(m as RunnerMessage));
  const closed = watchClose(child);
  child.send({ ...request, target: absolute }, () => undefined);
  return { child, closed };
}

function kill(child: ChildProcess): void {
  try {
    child.kill("SIGKILL");
  } catch {
    // already gone
  }
}

interface BatchState {
  outcomes: CallOutcome[];
  total: number;
  overall: boolean;
  active?: ChildProcess;
}

function runSegment(
  cwd: string,
  state: BatchState,
  base: Omit<RunnerRequest, "startIndex">,
  limits: SandboxLimits,
  collectors: Collectors,
): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    let watchdog: NodeJS.Timeout | undefined;
    const settle = () => {
      settled = true;
      clearTimeout(watchdog);
    };
    const arm = (extraMs = 0) => {
      clearTimeout(watchdog);
      if (state.outcomes.length >= state.total) return;
      watchdog = setTimeout(() => {
        if (settled || state.overall) return;
        settle();
        state.outcomes.push({ kind: "timeout", reason: "per-call" });
        kill(spawned.child);
      }, limits.perCallTimeoutMs + extraMs);
    };
    const onMessage = (m: RunnerMessage) => {
      if (settled) return;
      if (m.type === "start") arm();
      else if (m.type === "done" && m.outcome) {
        state.outcomes.push(m.outcome);
        arm();
      } else if (m.type === "load-error") {
        settle();
        while (state.outcomes.length < state.total) {
          state.outcomes.push({ kind: "load-error", message: m.message ?? "" });
        }
        setTimeout(() => kill(spawned.child), FINISH_GRACE_MS).unref();
      } else if (m.type === "finished") {
        settle();
        setTimeout(() => kill(spawned.child), FINISH_GRACE_MS).unref();
      }
    };
    const spawned = spawnRunner(cwd, { ...base, startIndex: state.outcomes.length }, onMessage, collectors);
    state.active = spawned.child;
    arm(STARTUP_GRACE_MS);
    void spawned.closed.then((exit) => {
      if (!settled && !state.overall) {
        state.outcomes.push({ kind: "crash", exitCode: exit.code, signal: exit.signal });
      }
      settle();
      resolve();
    });
  });
}

async function runBatch(
  cwd: string,
  target: ModuleTarget,
  fn: string,
  inputs: Wire[][],
  limits: SandboxLimits,
  collectors: Collectors,
  callStyle: CallStyle,
): Promise<{ outcomes: CallOutcome[]; terminatedBy: "completed" | "overall-timeout" }> {
  const state: BatchState = { outcomes: [], total: inputs.length, overall: false };
  const overallTimer = setTimeout(() => {
    state.overall = true;
    if (state.active) kill(state.active);
  }, limits.overallTimeoutMs);
  try {
    const base = { mode: "calls" as const, target, fn, inputs, callStyle };
    while (state.outcomes.length < state.total && !state.overall) {
      await runSegment(cwd, state, base, limits, collectors);
    }
  } finally {
    clearTimeout(overallTimer);
  }
  const terminated = state.overall && state.outcomes.length < state.total;
  while (state.outcomes.length < state.total) state.outcomes.push({ kind: "timeout", reason: "overall" });
  return { outcomes: state.outcomes, terminatedBy: terminated ? "overall-timeout" : "completed" };
}

async function runCalls(
  target: ModuleTarget,
  fnName: string,
  inputs: Wire[][],
  limits?: Partial<SandboxLimits>,
  callStyle: CallStyle = "call",
): Promise<SandboxRunResult> {
  const lim = { ...DEFAULT_LIMITS, ...limits };
  const collectors = newCollectors(lim);
  const { outcomes, terminatedBy } = await withTempCwd((cwd) => runBatch(cwd, target, fnName, inputs, lim, collectors, callStyle));
  return {
    outcomes,
    stdout: collectors.out.toString(),
    stderr: collectors.err.toString(),
    outputTruncated: collectors.out.truncated || collectors.err.truncated,
    terminatedBy,
  };
}

async function listExports(target: ModuleTarget, limits?: Partial<SandboxLimits>): Promise<ExportListing> {
  const lim = { ...DEFAULT_LIMITS, ...limits };
  return withTempCwd((cwd) => listIn(cwd, target, lim));
}

async function listIn(cwd: string, target: ModuleTarget, lim: SandboxLimits): Promise<ExportListing> {
  let listing: ExportListing | undefined;
  let loadError: RunnerMessage | undefined;
  const request: RunnerRequest = { mode: "list", target, fn: "", inputs: [], startIndex: 0 };
  const collectors = newCollectors(lim);
  const spawned = spawnRunner(
    cwd,
    request,
    (m) => {
      if (m.type === "exports") listing = m.listing;
      else if (m.type === "load-error") loadError = m;
    },
    collectors,
  );
  const timer = setTimeout(() => kill(spawned.child), lim.overallTimeoutMs);
  const exit = await spawned.closed;
  clearTimeout(timer);
  kill(spawned.child);
  if (listing) return listing;
  const stderr = collectors.err.toString();
  if (loadError) throw new SandboxLoadError(loadError.message ?? "load error", loadError.code, loadError.stack, stderr);
  throw new SandboxLoadError(`could not list exports (exit ${exit.code}, signal ${exit.signal})`, undefined, undefined, stderr);
}

// `pack` runs prepack, prepare and postpack scripts unless told not to.
const SCRIPTED_COMMANDS = new Set(["install", "i", "add", "ci", "install-test", "it", "pack"]);
const SAFE_ARG = /^[\w@./=:^~+-]+$/;

export function withIgnoreScripts(args: string[]): string[] {
  const scripted = args.length > 0 && SCRIPTED_COMMANDS.has(args[0]);
  return scripted && !args.includes("--ignore-scripts") ? [...args, "--ignore-scripts"] : args;
}

function killTree(child: ChildProcess): void {
  if (process.platform === "win32" && child.pid !== undefined) {
    spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  }
  kill(child);
}

async function runNpm(args: string[], cwd: string, limits?: Partial<SandboxLimits>): Promise<NpmResult> {
  const lim = { ...DEFAULT_LIMITS, ...limits };
  const finalArgs = withIgnoreScripts(args);
  const windows = process.platform === "win32";
  // On Windows npm is a .cmd file and needs a shell, so arguments are restricted to a safe character set.
  if (windows && !finalArgs.every((a) => SAFE_ARG.test(a))) {
    return { exitCode: null, stdout: "", stderr: "npm argument contains unsupported characters", terminatedBy: "completed" };
  }
  const collectors = newCollectors(lim);
  const child = spawn(windows ? "npm.cmd" : "npm", finalArgs, { cwd, shell: windows, stdio: "pipe" });
  child.stdout?.on("data", (c: Buffer) => collectors.out.push(c));
  child.stderr?.on("data", (c: Buffer) => collectors.err.push(c));
  const closed = watchClose(child);
  let overall = false;
  const timer = setTimeout(() => {
    overall = true;
    killTree(child);
  }, lim.overallTimeoutMs);
  const exit = await closed;
  clearTimeout(timer);
  return {
    exitCode: exit.code,
    stdout: collectors.out.toString(),
    stderr: collectors.err.toString(),
    terminatedBy: overall ? "overall-timeout" : "completed",
  };
}

export const sandbox: Sandbox = { runCalls, listExports, runNpm };

export function createSandbox(): Sandbox {
  return sandbox;
}
