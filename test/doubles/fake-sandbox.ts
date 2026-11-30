import type {
  CallOutcome,
  CallStyle,
  ExportListing,
  ModuleTarget,
  NpmResult,
  Sandbox,
  SandboxLimits,
  SandboxRunResult,
} from "../../src/sandbox/sandbox.js";
import type { Wire } from "../../src/wire/codec.js";

export interface RecordedCall {
  targetKind: ModuleTarget["kind"];
  entryPath: string;
  fnName: string;
  inputs: Wire[][];
}

export type OutcomeScript = (call: RecordedCall) => CallOutcome[];
export type ScriptEntry = CallOutcome[] | OutcomeScript;

export interface FakeSandboxOptions {
  scripts?: Record<string, ScriptEntry>;
  queue?: ScriptEntry[];
  fallback?: ScriptEntry;
  exports?: ExportListing | ((target: ModuleTarget) => ExportListing);
  npm?: NpmResult | ((args: string[], cwd: string) => NpmResult);
}

const EMPTY_LISTING: ExportListing = { names: [], functionNames: [], hasDefault: false, defaultIsFunction: false };

export class FakeSandbox implements Sandbox {
  readonly calls: RecordedCall[] = [];
  /** Requested call style per entry in `calls`, same index. */
  readonly callStyles: (CallStyle | undefined)[] = [];
  readonly npmCalls: { args: string[]; cwd: string }[] = [];
  readonly listExportsCalls: ModuleTarget[] = [];
  private readonly queue: ScriptEntry[];

  constructor(private readonly options: FakeSandboxOptions = {}) {
    this.queue = [...(options.queue ?? [])];
  }

  enqueue(entry: ScriptEntry): this {
    this.queue.push(entry);
    return this;
  }

  async runCalls(
    target: ModuleTarget,
    fnName: string,
    inputs: Wire[][],
    _limits?: Partial<SandboxLimits>,
    callStyle?: CallStyle,
  ): Promise<SandboxRunResult> {
    const call: RecordedCall = {
      targetKind: target.kind,
      entryPath: target.entryPath,
      fnName,
      inputs: inputs.map((args) => [...args]),
    };
    this.calls.push(call);
    this.callStyles.push(callStyle);
    const scripts = this.options.scripts ?? {};
    const entry =
      scripts[`${target.kind}:${fnName}`] ?? scripts[fnName] ?? this.queue.shift() ?? this.options.fallback;
    const scripted = entry === undefined ? undefined : typeof entry === "function" ? entry(call) : entry;
    const outcomes = inputs.map((_, i): CallOutcome => {
      return scripted?.[i] ?? { kind: "return", value: null as unknown as Wire };
    });
    return { outcomes, stdout: "", stderr: "", outputTruncated: false, terminatedBy: "completed" };
  }

  async listExports(target: ModuleTarget, _limits?: Partial<SandboxLimits>): Promise<ExportListing> {
    this.listExportsCalls.push(target);
    const e = this.options.exports;
    return typeof e === "function" ? e(target) : (e ?? EMPTY_LISTING);
  }

  async runNpm(args: string[], cwd: string, _limits?: Partial<SandboxLimits>): Promise<NpmResult> {
    this.npmCalls.push({ args: [...args], cwd });
    const n = this.options.npm;
    if (typeof n === "function") return n(args, cwd);
    return n ?? { exitCode: 0, stdout: "", stderr: "", terminatedBy: "completed" };
  }
}
