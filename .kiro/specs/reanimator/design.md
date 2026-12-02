# Design Document

## Overview

Reanimator is a TypeScript tool that revives abandoned npm packages. It has two capabilities that share one codebase:

- **Scanner** (Simple priority): reads a `package.json` or `package-lock.json`, asks the npm registry about each dependency, and flags packages that are deprecated or stale.
- **Resurrection_Pipeline** (MVP priority): runs one chosen package through four steps. **Analyze** writes a Behavior_Spec. **Test** generates fast-check property tests and input generators. **Patch** applies one narrow modernization (CommonJS-only to dual CJS/ESM). **Prove** runs identical Pinned_Seed inputs through the Original_Version and both entry points of the Patched_Version and compares the outcomes.

Two front ends drive the same library code: the **CLI** (MVP) and a local web **Dashboard** (Stretch). Neither front end contains pipeline logic. Both call `runResurrection()` and `scan()`, so Requirement 13.4 and 13.5 hold by construction.

Random testing is evidence, not proof. The Disclaimer is part of the `EquivalenceReport` type, is written into every output format, and is checked by a property test.

The Verdict has three values: `pass`, `fail`, and `inconclusive`. A `pass` requires at least one compared function (Requirement 8.2). The report records `functionsTotal` and `functionsCompared` and displays "Functions compared: N of M" (Requirement 8.11). When no function was compared and nothing failed, the verdict is `inconclusive` with a warning (Requirement 8.12).

### Design Decisions

| Decision | Choice | Rationale |
|---|---|---|
| Sandbox mechanism | `child_process.fork` with an IPC channel, one child per execution | Required by Requirement 7. IPC keeps results separate from any noise the package prints to stdout or stderr. |
| Sandbox claim | Not a security boundary | Child processes share the user's filesystem, network, and environment. Requirement 7.7 and 7.8 forbid claiming otherwise. |
| Per-call timeout enforcement | Parent process watchdog that kills and respawns the child | A synchronous infinite loop in package code cannot be interrupted from inside the child. Only the parent can stop it. |
| Input generation location | In the Reanimator process, then sent to the child as JSON | The same `fast-check` seed then yields the same inputs for every execution (Requirement 6.4, 6.13). |
| Value transport | A small tagged JSON codec ("wire format") | Plain JSON loses `undefined`, `NaN`, `-0`, `Infinity`, and `bigint`. The codec keeps them, so deep equality is meaningful and reports round-trip through JSON. |
| Equality | `util.isDeepStrictEqual` on decoded values; errors by `name` and `message` | Matches Requirement 6.7 and 6.8. |
| CLI parsing | `node:util` `parseArgs` in strict mode | No dependency. Errors map directly to exit code 2. |
| Web server | `node:http` plus Server-Sent Events (SSE) | Progress is one-way server-to-client. SSE needs no library, and the browser `EventSource` reconnects on its own. |
| Dashboard front end | Static HTML, CSS, and one TypeScript module compiled to JS, no framework | Stretch scope. Keeps the dependency surface small. |
| Package acquisition | `npm install --ignore-scripts --omit=dev` into a job directory | The package needs its runtime dependencies to run. `npm pack` alone would not provide them. |
| Dual-package detection | Root `exports` map has both an `import` and a `require` condition | Simple, deterministic, and testable. |
| No comparable functions | Verdict `inconclusive` when zero functions are compared (for example, every function was flaky), plus a `warnings` entry | A `pass` with nothing compared would be misleading. The report records `functionsTotal` and `functionsCompared` so coverage is visible. This implements Requirements 8.2, 8.11, and 8.12. |
| Non-npm package source | CLI exit code 2 (invalid option value) with a message saying only npm is supported | Requirement 13.3 requires a message. Exit code 2 follows Requirement 9.13. |
| Job history | In-memory map in `src/server/jobs.ts`, listed by `GET /api/jobs`, lost when the server stops | Implements Requirements 14.15 to 14.25. Persistence needs a storage format and cleanup rules, so it is out of scope for this version. |
| Mismatch details | Reuse `mismatchDetails` and `timeoutDetails` that `EquivalenceReport` already holds; no report, Prover, or pipeline change | The Prover records up to `MAX_DETAIL_RECORDS` (20) per entry point (Requirement 6.12) and keeps exact totals. The Report_View shows the first 10 per property and derives the "not shown" count from the exact totals. |
| Client-side validation | The Package_Spec patterns are copied into `src/web/view-models.ts` | The static server serves only `dist/web`, so a browser module cannot import `src/package/package-source.ts`. Property 34 checks the copy against `parsePackageSpec` and the server rules. |
| Restore on reload | The Dashboard fetches `GET /api/jobs/:id` first, then opens the SSE stream only for a running job | The snapshot returns 404 for an unknown job (a bare `EventSource` reports only a generic error) and fills the view before any replay arrives. |
| Stop messages | `describeStop` matches the stopped step and fixed phrases in the pipeline reason text | The report stores the reason as free text. A reason code would change the report schema for a display need. A unit test feeds the real pipeline reasons through `describeStop`. |
| Dashboard look | Plain CSS custom properties, self-hosted woff2 fonts, and SVG instruments built from pure model functions in `src/web/view-models.ts` | Implements Requirement 15 without a framework or a runtime dependency. The models are pure, so property tests cover the state and geometry, and the SVG layer only draws them. |
| Apparatus state | `apparatusState(progress, hasJob)`, a pure function of the progress state, evaluated by an ordered rule table | One source of truth for the Apparatus, the Alive_Station, and the arcs, so the picture can never show "alive" without a `pass` verdict. |
| Report_Hash | `crypto.subtle.digest('SHA-256')` over the downloaded `report.json` bytes, labelled as a hash and not a signature | No dependency, and the hash matches what a user gets from the download link. A signature would need a key that Reanimator does not have. |
| Static assets | `resolveAsset` in `src/server/static.ts` with an extension table, files read as `Buffer`, assets only under `assets/` | The old text-only read corrupts binary files. One pure function keeps the traversal guard testable. |
| Pipeline log events | A new `log` variant of `JobEvent` emitted through the existing `onEvent`, at most 500 stored for each job | Additive for the CLI, SSE replay, and reducers, and bounded in memory. Implements Requirement 16. |
| Optional plates | `assets/plates/plates.json` read at start, ignored when missing or invalid | Public-domain engravings can be added without code changes, and the Dashboard looks complete without them. |

### Research Findings

- **fast-check determinism.** `fc.sample(arbitrary, { seed, numRuns })` returns the same values for the same seed and arbitrary, and `fc.jsonValue()` generates JSON-compatible values. Reanimator uses these directly instead of implementing its own random generator. Source: [fast-check documentation](https://fast-check.dev/).
- **Child processes.** `child_process.fork()` spawns a Node child with an IPC channel (`process.send`), and `silent: true` pipes the child's stdout and stderr to the parent. The parent can `kill('SIGKILL')` a child that is stuck in a synchronous loop. Source: [Node.js child_process](https://nodejs.org/api/child_process.html).
- **Argument parsing.** `util.parseArgs` with `strict: true` throws on unknown options, which the CLI converts into usage output and exit code 2. Source: [Node.js util.parseArgs](https://nodejs.org/api/util.html#utilparseargsconfig).
- **Dual packages.** The `exports` field supports conditional exports (`import` and `require`), and `module.createRequire` lets an ES module load a CommonJS file. Without an `exports` field, deep imports such as `pkg/lib/x.js` work. Adding `exports` would block them unless a subpath pattern such as `"./*": "./*"` is added. Source: [Node.js packages](https://nodejs.org/api/packages.html).
- **Install scripts.** `npm install --ignore-scripts` skips lifecycle scripts of the package and its dependencies. Source: [npm install docs](https://docs.npmjs.com/cli/v10/commands/npm-install).
- **Registry data.** The full package document at `https://registry.npmjs.org/<name>` contains `time` (publish time per version) and `versions[v].deprecated`. The abbreviated install document lacks `time`, so the Scanner requests the full document. Source: [npm registry API](https://github.com/npm/registry/blob/main/docs/REGISTRY-API.md).

### Build Order

Requirements carry priorities, and the build order follows them:

1. **MVP**: wire codec, Sandbox, package source (acquisition), Analyzer, Test_Generator, Patcher, Prover, report generator, Resurrection_Pipeline, CLI with the `resurrect` command and `--help`, usage, and exit-code handling.
2. **Simple**: Scanner (manifest parsing, registry client, flagging) and the CLI `scan` command. Requirement 9.1 and 9.9 to 9.10 are MVP-priority CLI behavior that depends on the Scanner, so the CLI argument layer is built in the MVP phase with the `scan` handler wired in when the Scanner lands.
3. **Stretch**: local web server, SSE progress, Dashboard views, and the CLI `serve` command, followed by the Dashboard usability work of Requirement 14 (resurrect form, mismatch details, job history, clearer states and errors), the laboratory visual design of Requirement 15, and the pipeline log events of Requirement 16. The Stretch dashboard work is delivered in three review phases that each end with a screenshot checkpoint: the design system and shell, then the pipeline events and the instrument views, then states, motion, responsive layout, and accessibility.

Code under `src/server` and `src/web` never gets imported by MVP or Simple modules, so the Stretch phase can be skipped without affecting the rest.

## Architecture

### Component Overview

```mermaid
flowchart TB
    subgraph FrontEnds[Front ends]
        CLI[CLI<br/>scan / resurrect / serve]
        WEB[Dashboard<br/>static HTML + JS]
    end
    SRV[Local web server<br/>node:http + SSE]
    subgraph Core[Core library]
        SC[Scanner]
        PIPE[Resurrection_Pipeline]
        REP[Report generator]
    end
    subgraph Steps[Pipeline steps]
        AN[Analyzer]
        TG[Test_Generator]
        PA[Patcher]
        PR[Prover]
    end
    SBX[Sandbox<br/>child-process runner]
    PKG[PackageSource<br/>npm install --ignore-scripts]
    REG[(npm registry)]
    CHILD[[Child process<br/>runner.cjs]]

    CLI --> SC
    CLI --> PIPE
    CLI -->|serve| SRV
    WEB -->|HTTP + SSE| SRV
    SRV --> SC
    SRV --> PIPE
    SC --> REG
    PIPE --> AN --> TG --> PA --> PR
    AN --> PKG
    AN --> SBX
    PA --> SBX
    PR --> SBX
    PKG --> REG
    SBX -->|fork + IPC| CHILD
    PIPE --> REP
```

The Dashboard never runs package code. Only the Sandbox forks child processes that load package code.

### Resurrection Pipeline

```mermaid
flowchart LR
    START([job start]) --> A[Analyze]
    A -->|Behavior_Spec| T[Test]
    T -->|artifacts + compile OK| P[Patch]
    P -->|Patched_Version| V[Prove]
    V --> R[Equivalence_Report<br/>JSON + Markdown]
    A -.->|not found / no exports| STOP[Stopped report<br/>verdict = fail]
    T -.->|compile error| STOP
    P -.->|already dual / missing exports| STOP
    V -.->|internal failure| STOP
    STOP --> R
```

Every stop path ends in the same report generator, so Requirement 8.10 has one implementation.

### Prove Step

```mermaid
sequenceDiagram
    participant PV as Prover
    participant GEN as Input generator (fast-check)
    participant SB as Sandbox
    participant OA as Original run A
    participant OB as Original run B
    participant PC as Patched CJS
    participant PE as Patched ESM

    PV->>GEN: sample(seed, runs) per function
    GEN-->>PV: inputs[]
    PV->>SB: run(original, fn, inputs) run A
    SB->>OA: fork + calls
    OA-->>PV: outcomesA[]
    PV->>SB: run(original, fn, inputs) run B
    SB->>OB: fork + calls
    OB-->>PV: outcomesB[]
    PV->>PV: outcomesA != outcomesB ? mark flaky, skip fn
    PV->>SB: run(patched CJS, fn, inputs)
    SB->>PC: fork + require
    PC-->>PV: outcomesCjs[]
    PV->>SB: run(patched ESM, fn, inputs)
    SB->>PE: fork + import
    PE-->>PV: outcomesEsm[]
    PV->>PV: compare A vs Cjs, A vs Esm per case
```

The Prover loads the Original_Version with `require` against `original/node_modules/<pkg>`. The same fixed list of inputs goes to all four executions, and run A is the baseline for comparison. Run B exists only to detect Non_Deterministic_Functions.

### Sandbox Child-Process Runner

```mermaid
sequenceDiagram
    participant H as Host (Sandbox.run)
    participant C as Child (runner.cjs)
    H->>C: fork(runner.cjs), send {target, fn, inputs, startIndex, callStyle}
    H->>H: start Overall_Timeout timer (30 s)
    loop each case i
        C-->>H: IPC {type: "start", i}
        H->>H: start Per_Call_Timeout timer (5 s)
        C->>C: call fn(...decode(inputs[i])) or new fn(...), then drain microtasks (no event-loop turn)
        C-->>H: IPC {type: "done", i, outcome}
        H->>H: clear per-call timer
    end
    alt per-call timer fires
        H->>C: SIGKILL
        H->>H: record outcome[i] = timeout
        H->>C: respawn with startIndex = i + 1
    else child exits early
        H->>H: record outcome[i] = crash (exit code / signal)
        H->>C: respawn with startIndex = i + 1
    else Overall_Timeout fires
        H->>C: SIGKILL
        H->>H: record remaining cases as timeout (reason: overall)
    end
    C-->>H: IPC {type: "finished"}, then process.exit(0) once the message is sent
    H-->>H: return SandboxRunResult
```

### Dashboard Progress Flow

```mermaid
sequenceDiagram
    participant B as Browser
    participant S as Local server
    participant P as Resurrection_Pipeline
    B->>S: POST /api/jobs {package, seed?, runs?}
    S->>P: runResurrection(opts, onEvent)
    S-->>B: 202 {jobId}
    B->>S: GET /api/jobs/:id/events (SSE)
    loop each step transition
        P-->>S: onEvent(JobEvent)
        S-->>B: event: step data: {...}
    end
    P-->>S: onEvent(done, report)
    S-->>B: event: done
    B->>S: GET /api/jobs/:id/report.json
    B->>B: show Report_View
```

### Dashboard Reload Flow
```mermaid
sequenceDiagram
    participant B as Browser
    participant S as Local server
    B->>S: GET /api/jobs/:id (page loaded at #/progress/:id or #/report/:id)
    alt unknown id (404)
        S-->>B: {error: "Unknown job."}
        B->>B: show "job is unknown, jobs live until the server restarts" + link to Graveyard
    else job known
        S-->>B: JobSnapshot (status, verdict, steps, report?)
        B->>B: progressFromSnapshot / reportAvailability, render
        opt Progress_View and status = running
            B->>S: GET /api/jobs/:id/events (SSE, full replay)
            S-->>B: step events, then done or error
        end
    end
```
The same sequence runs on a normal navigation, so a reload and a click on a History_List link take one code path.
### Module Layout

```
src/
  wire/        codec.ts                 tagged JSON codec for values and errors
  sandbox/     sandbox.ts, runner.cjs, capped-collector.ts
  package/     package-source.ts        npm acquisition (ignore-scripts)
  analyzer/    analyzer.ts, behavior-spec.ts
  testgen/     test-generator.ts, arbitraries.ts, compile-check.ts
  patcher/     patcher.ts, esm-wrapper.ts, tree-diff.ts
  prover/      prover.ts, compare.ts
  report/      report.ts, markdown.ts, verdict.ts
  pipeline/    pipeline.ts, events.ts, log-messages.ts
  scanner/     manifest.ts, registry.ts, scanner.ts
  cli/         cli.ts, args.ts, exit-codes.ts
  server/      server.ts, jobs.ts, sse.ts, api-types.ts, static.ts (Stretch)
  web/         index.html, styles.css, app.ts, view-models.ts, components.ts   (Stretch)
    svg/       shared.ts, analyze.ts, test.ts, patch.ts, prove.ts, apparatus.ts, jar.ts, states.ts   pure SvgNode builders
    assets/    fonts/ (woff2 and licenses/), textures/ (optional), plates/ (optional plates.json and images)
test/          unit, property, fixtures/
```

## Components and Interfaces

### Wire Codec

```ts
/** JSON-safe representation of any value that package code can accept or return. */
export type Wire =
  | null | boolean | number | string
  | Wire[]
  | { [key: string]: Wire };

export function encode(value: unknown): Wire;
export function decode(wire: Wire): unknown;

/** Tagged forms: {"$t":"undefined"}, {"$t":"nan"}, {"$t":"inf","s":1|-1},
 *  {"$t":"negzero"}, {"$t":"bigint","v":"123"}, {"$t":"obj","v":{...}} (escape for user keys named "$t"),
 *  {"$t":"unserializable","type":"function"}, {"$t":"oversize","bytes":N},
 *  {"$t":"instance","ctor":"Name","v":{...}} from encodeInstance(object) for objects made by `new`; decode keeps it as is. */
```

Functions, symbols, and values larger than 64 KiB after encoding become `unserializable` or `oversize` markers. These markers are deterministic, so two runs that return the same unserializable thing still compare equal.

### Sandbox

The Sandbox is a convenience limit, **not a security boundary**. The child inherits the parent's environment, filesystem access, and network access. It guarantees only the five behaviors listed in Requirement 7.7.

```ts
export interface SandboxLimits {
  overallTimeoutMs: number;   // default 30_000
  perCallTimeoutMs: number;   // default 5_000
  outputCapBytes: number;     // default 1_048_576 (1 MiB), applies to stdout + stderr capture
}
export const DEFAULT_LIMITS: SandboxLimits;

export type ModuleTarget =
  | { kind: 'cjs'; entryPath: string }   // loaded with require()
  | { kind: 'esm'; entryPath: string };  // loaded with import(pathToFileURL(...))

export type CallOutcome =
  | { kind: 'return'; value: Wire }
  | { kind: 'throw'; name: string; message: string }
  | { kind: 'timeout'; reason: 'per-call' | 'overall' }
  | { kind: 'crash'; exitCode: number | null; signal: string | null }
  | { kind: 'load-error'; message: string };

export interface SandboxRunResult {
  outcomes: CallOutcome[];           // same length and order as the inputs
  stdout: string;                    // captured, truncated at outputCapBytes
  stderr: string;
  outputTruncated: boolean;
  terminatedBy: 'completed' | 'overall-timeout';
}

export interface Sandbox {
  /** Calls `target[fnName](...input)` for each input, each in order, inside child processes. */
  runCalls(target: ModuleTarget, fnName: string, inputs: Wire[][], limits?: Partial<SandboxLimits>, callStyle?: CallStyle): Promise<SandboxRunResult>;
  /** Lists own enumerable export names, which are functions, and each function's call style. Used by Analyzer and Patcher. */
  listExports(target: ModuleTarget, limits?: Partial<SandboxLimits>): Promise<ExportListing>;
  /** Runs `npm` with fixed arguments. Always includes --ignore-scripts for install commands. */
  runNpm(args: string[], cwd: string, limits?: Partial<SandboxLimits>): Promise<NpmResult>;
}

export type CallStyle = 'call' | 'construct';          // default 'call'
export interface ExportListing {
  names: string[]; functionNames: string[]; hasDefault: boolean; defaultIsFunction: boolean;
  callStyles?: Record<string, CallStyle>;               // per function name, plus 'default' when it is a function
}
export interface NpmResult { exitCode: number | null; stdout: string; stderr: string; terminatedBy: 'completed' | 'overall-timeout' }

/** Collects at most `cap` bytes and discards the rest. */
export class CappedCollector {
  constructor(cap: number);
  push(chunk: Buffer | string): void;
  toString(): string;
  readonly bytes: number;       // retained bytes, always <= cap
  readonly truncated: boolean;
}

export function buildInstallArgs(name: string, version: string): string[];
// -> ['install', '--ignore-scripts', '--omit=dev', '--no-audit', '--no-fund', `${name}@${version}`]
```

Design details:

- **One execution = one `runCalls` batch** (one function, one target, a list of inputs). The Overall_Timeout of 30 seconds applies to the batch. If it fires, the host kills the child and records every case without an outcome as `{ kind: 'timeout', reason: 'overall' }`. Because these count as Timeout_Cases, they cause a `fail` verdict.
- **Per-call timeout.** The child sends `{type: 'start', i}` before each call. The host starts a timer on that message. If the timer fires, the host sends `SIGKILL`, records `timeout/per-call` for case `i`, and respawns the child with `startIndex = i + 1`. This also covers calls that return a never-resolving promise. The child awaits returned promises.
- **End of a child.** `watchClose` resolves for a forked child only when it has exited and its IPC channel has disconnected (or on `close`). Node emits `disconnect` after every message already read, so results the child sent before `process.exit(0)` always reach the host. An earlier version resolved 200 ms after `exit`; a host whose event loop was busy past that window recorded the unread cases as crashes with exit code 0 (seen once on `request@2.88.2`, `del`, case 47). If the channel never disconnects (a grandchild keeps it open), a 5 s idle fallback resolves, measured from the last message and checked in `setImmediate` so waiting data is read first. Children without IPC (npm) keep the 200 ms grace after `exit`.
- **Crash handling.** If the child exits during case `i` (for example, package code calls `process.exit`), the host records `crash` for case `i` and respawns. Two versions that both crash on a case compare as equal. Requirement 7.6 holds because the host process never throws on child failure.
- **Receiver and call style.** A `call` uses `Reflect.apply(fn, receiver, args)`, where the receiver is `module.exports` for CJS and the namespace's object or function `default` for ESM (else the namespace). A `construct` uses `Reflect.construct(fn, args)`. `listExports` classifies each constructible function in the child: `construct` when its source starts with `class`, when its own `prototype` object has keys other than `constructor`, or when it has an own `prototype` and its name starts with A-Z; otherwise `call`. Arrow, bound, async and generator functions stay `call`. The uppercase rule can misclassify a capitalised factory; it is applied identically to every run.
- **Instances.** An object returned by a `construct` call is encoded as `{ $t: 'instance', ctor, v }`: the prototype's constructor name (or `''`) and the own enumerable string-keyed properties in Wire form. A throwing getter becomes `{ $t: 'unserializable', type: 'getter-error' }`, a reference back to the instance a `cycle` marker, and the 64 KiB limit applies. `decode` leaves the tag as is, so instances compare by constructor name and properties, not identity. A factory returning a plain object yields `ctor: 'Object'`.
- **Late errors.** After each call the child awaits a returned promise, then drains microtasks with a fixed number of `queueMicrotask` hops; it never waits a macrotask turn. An `uncaughtException` raised synchronously during the call or that drain (for example from a `queueMicrotask` callback) replaces the outcome with `throw` (name, message) for that call. While a returned promise is pending the window is closed. Errors from timers, I/O callbacks, `setImmediate` and `process.nextTick` only run outside every window; a process-level `uncaughtException` handler swallows them, so they are attributed to no call and cannot end the child mid-batch. Node reports unhandled rejections only once the microtask queue is empty, so they never surface inside a window; an `unhandledRejection` handler swallows them. A rejected promise the call returns is still its `throw` outcome.
- **Open handles.** The child sends `finished` and then calls `process.exit(0)` from the send callback, so sockets, timers and intervals left by package code do not keep it alive. The host keeps its per-call and overall timers and kills the child if it does not exit. Network access is not isolated.
- **Load error.** If the module fails to load, the child sends `load-error` and every case gets that outcome without respawns.
- **Output cap.** Child stdout and stderr go through `CappedCollector`. Extra bytes are discarded and `outputTruncated` is set. Return values travel over IPC and are separately limited to 64 KiB each by the codec (`oversize` marker).
- **Install scripts.** `runNpm` is only called by `PackageSource`, which builds arguments with `buildInstallArgs`. The `--ignore-scripts` flag is always present.
- **Install timeout.** `PackageSource` passes `{ overallTimeoutMs: installTimeoutMs }` to `runNpm`, with `INSTALL_TIMEOUT_MS = 120_000` as the default (`createPackageSource(sandbox, { installTimeoutMs })`). A package with many dependencies can need more than the 30 s Overall_Timeout to install, especially while other processes load the machine. `npm pack` keeps the 30 s default.
- **Test hooks.** `SandboxLimits` can be lowered by tests (for example 100 ms per call). The defaults in `DEFAULT_LIMITS` are the values from the requirements.
- **Documentation.** The CLI prints this warning to standard error for every `resurrect`, and the README repeats it: *The Sandbox is not a security boundary. Run Reanimator on untrusted packages only inside a disposable environment such as a container or a virtual machine.*

### PackageSource

```ts
export interface PackageSource {
  /** Installs `name@version` (default: dist-tags.latest) into `<dir>`, returns the package directory. */
  acquire(spec: NpmPackageSpec, dir: string): Promise<AcquiredPackage>;
}
export interface NpmPackageSpec { name: string; version?: string }
export interface AcquiredPackage {
  name: string; version: string;
  installRoot: string;      // contains node_modules/
  packageDir: string;       // installRoot/node_modules/<name>
}
export class NpmPackageNotFoundError extends Error {}
export function parsePackageSpec(input: string): NpmPackageSpec;   // throws UnsupportedSourceError for git:, github:, file:, http(s):, etc.
export function formatPackageSpec(spec: NpmPackageSpec): string;
```

The real implementation uses `Sandbox.runNpm`. Tests inject a fixture implementation that copies a directory, so no pipeline test needs the network.

### Analyzer

```ts
export interface Analyzer {
  analyze(pkg: AcquiredPackage, outDir: string, sandbox: Sandbox): Promise<BehaviorSpec>;
}
export function analyzeSource(input: { files: SourceFile[]; declarations: SourceFile[]; runtimeExports: ExportListing }): ExportedFunctionSpec[];
```

- Uses the TypeScript compiler API to parse the files named by the package `types` or `typings` field, and the source files reachable from `main`.
- Uses `Sandbox.listExports` to get the runtime export names and which of them are functions. A function listed at runtime but with no declaration gets inferred types.
- Stores each function's `callStyle` from the original's listing (`withCallStyles`), so the Prover never derives it from patched code.
- Declared parameter types map to `TypeDescriptor` through a fixed table (`string`, `number`, `boolean`, `null`, arrays, object literals, unions, literal types). Anything else (generics, intersections, conditional types) becomes `unknown`.
- Without declarations, types are inferred from default values and JSDoc `@param` tags where present, marked `provenance: 'inferred'`. Otherwise `unknown`.
- Throws `PackageNotFoundError` (Requirement 3.6) or `NoTestableExportsError` (Requirement 3.7). The pipeline converts these into a stopped report.
- Writes `behavior-spec.json` to the job output directory.

### Test_Generator

```ts
export interface TestGenerator {
  generate(spec: BehaviorSpec, outDir: string, options: { seed: number }): Promise<GeneratedArtifacts>;
}
/** Single source of truth for input generation. Used by generated files AND by the Prover. */
export function arbitraryFor(type: TypeDescriptor): fc.Arbitrary<unknown>;   // unknown -> fc.jsonValue()
export function typeKey(type: TypeDescriptor): string;                       // canonical string, equal types give equal keys
export function sampleInputs(spec: ExportedFunctionSpec, seed: number, runs: number): unknown[][];
export function checkCompiles(files: string[]): CompileDiagnostic[];
```

- Emits `tests/generators.ts` with one exported arbitrary per distinct `typeKey`, and `tests/<function>.property.ts` per exported function. Each emitted generator calls `arbitraryFor` with the literal descriptor, so the files and the Prover cannot drift apart.
- Each Property_Test asserts only that two calls with the same input return deeply equal values or throw errors with the same name and message. It runs against the Original_Version and uses the supplied seed in `fc.assert(..., { seed, numRuns })`.
- After writing, `checkCompiles` runs `ts.createProgram` and reports diagnostics. Any diagnostic stops the job with the file name and message (Requirement 4.6).

### Patcher

```ts
export interface Patcher {
  patch(original: AcquiredPackage, jobDir: string, sandbox: Sandbox): Promise<PatchResult>;
}
export type PatchResult =
  | { status: 'patched'; patched: AcquiredPackage; summary: PatchSummary }
  | { status: 'no-patch'; reason: 'already-dual' }
  | { status: 'failed'; reason: 'missing-exports'; missingNames: string[] }
  | { status: 'failed'; reason: 'unsupported-format'; detail: string };

export function isDualPackage(pkgJson: PackageJson): boolean;
export function patchPackageJson(pkgJson: PackageJson, mainFile: string): PackageJson;   // pure
export function generateEsmWrapper(exportNames: string[], cjsRelativePath: string): string; // pure
export function diffExportNames(original: string[], esm: string[]): string[];            // names missing from esm
export function diffTrees(before: FileHashMap, after: FileHashMap): PatchSummary;        // pure
export function hashTree(dir: string): Promise<FileHashMap>;
```

Patch algorithm:

1. Copy the entire `original.installRoot` to `<jobDir>/patched` (the Working_Copy). `original/` is never written to; `hashTree(original)` is recorded before and after, and a difference aborts the job as an internal error.
2. If `isDualPackage` is true, return `no-patch` (Requirement 5.6). A package with `"type": "module"` and no `require` condition is `unsupported-format`, because the MVP patch covers CommonJS-only packages.
3. Write `esm/index.mjs` using `createRequire` to load the CommonJS main file and re-export every runtime export name, plus `default` when the module itself is the export:
   ```js
   import { createRequire } from 'node:module';
   const require = createRequire(import.meta.url);
   const m = require('../index.js');
   export const add = m.add;
   export default m;
   ```
4. Update only the `exports` field (and `module` as a convenience) of the patched `package.json`. The generated map is `{ ".": { "import": "./esm/index.mjs", "require": "./<main>" }, "./package.json": "./package.json", "./*": "./*" }`. The `"./*"` pattern preserves existing deep imports. No dependency field is touched. When the original `package.json` has `types` (or else `typings`), a `types` condition pointing at that file (normalized to `./...`) comes first in `exports["."]`, before `import` and `require`; no `.d.mts` file is generated. When the original has a `files` allow-list, `esm/index.mjs` is appended to it so `npm pack` includes the new entry.
5. Load the ESM entry through `Sandbox.listExports`. `diffExportNames(original, esm)` returns the missing names; any missing name stops the job (Requirement 5.7).
6. Compute `diffTrees(hashTree(original) , hashTree(patched))` and write `patch-summary.json`. Its paths are relative to `patched/` (for example `node_modules/left-pad/esm/index.mjs`).

`patched/` is an npm install tree, not the package itself: it holds the staging `package.json` written by PackageSource, `package-lock.json` and `node_modules/`. The real package root is `patched/node_modules/<name>/` (`packageDirFor`), and the same holds for `original/`.

#### Deliverable (`src/patcher/deliverable.ts`)

After a `patched` result, the pipeline's Patch step calls `buildDeliverable(sandbox, original, patched, jobDir, summary)`:

1. **Tarball.** `Sandbox.runNpm(["pack", "--json", "--pack-destination", <relative path from the package root to jobDir, forward slashes>], cwd = patched/node_modules/<name>)`. `runNpm` appends `--ignore-scripts` for `pack` (prepack, prepare and postpack never run), and the relative destination keeps backslashes out of the arguments on Windows. The JSON result must list `package.json` and `esm/index.mjs`; the produced file is renamed (overwriting an earlier one) to `<name>-<version>-reanimated.tgz`, with a scoped `@scope/pkg` becoming `scope-pkg-<version>-reanimated.tgz` and any other character outside `[A-Za-z0-9._-]` replaced by `_`.
2. **Diff.** `patch.diff` is a unified diff (`--- a/<path>`, `+++ b/<path>`, `/dev/null` for added or removed files, `@@` hunks with 3 lines of context) of `original/node_modules/<name>/` against `patched/node_modules/<name>/`, covering exactly the files in `patch-summary.json`, with paths relative to the package root. `src/patcher/unified-diff.ts` is a pure LCS line diff; files over 512 KiB or that are not UTF-8 text print `Binary or large file not shown`.
3. **Failure handling.** A failure of either artifact never fails the job: the Patch step logs a `warn` (`Packing the patched package failed: <reason>` or `Writing patch.diff failed: <reason>`), the artifact is `null`, the reason goes into `unavailableReason`, and Prove still runs.

```ts
interface DeliverableFile { file: string; path: string; bytes: number }
interface Deliverable {
  tarball: DeliverableFile | null;
  diff: DeliverableFile | null;
  summary: PatchSummary;          // paths relative to the package root
  packageRoot: string;            // "patched/node_modules/<name>"
  typesCondition: boolean;
  unavailableReason?: string;
}
```

`ResurrectResult.deliverable` carries it; runs that stopped at or before Patch have `deliverable: null` and the reason is `report.stoppedAt`. The EquivalenceReport schema is unchanged, so the Report_Hash still covers the same report. A patched package whose verdict is `fail` is **not verified equivalent**; a `pass` means only that no differences were found on the sampled inputs, which is evidence, not formal proof.

### Prover

```ts
export interface ProveOptions { seed: number; runs: number; limits?: Partial<SandboxLimits> }
export interface Prover {
  prove(input: {
    spec: BehaviorSpec; original: AcquiredPackage; patched: AcquiredPackage;
    options: ProveOptions;
  }, sandbox: Sandbox, onProgress?: (e: ProveProgress) => void): Promise<ProveResult>;
}
export interface ProveResult {
  properties: PropertyResult[];
  excludedFunctions: FlakyExclusion[];
}

export type Comparison = { equal: true } | { equal: false; mismatchKind: 'value' | 'error' | 'kind' };
export function compareOutcomes(original: CallOutcome, patched: CallOutcome): Comparison;
export function selectSeed(userSeed: number | undefined, random: () => number): { seed: number; source: 'user' | 'generated' };
```

How the Prover loads targets:

| Execution | Target | Loaded with |
|---|---|---|
| Original run A and run B | `original.packageDir` resolved through its `package.json` `main` (default `index.js`) | `require` (`kind: 'cjs'`) |
| Patched CJS | `patched.packageDir` resolved through `exports["."].require` | `require` (`kind: 'cjs'`) |
| Patched ESM | `patched.packageDir` resolved through `exports["."].import` | `import()` (`kind: 'esm'`) |

Algorithm per function `f`:

1. `inputs = sampleInputs(f, seed, runs)` encoded with `encode`. `style = f.callStyle ?? 'call'`, read from the BehaviorSpec; all four executions below get the same `style`, so patched code never influences it.
2. Run the Original_Version twice (runs A and B) with `inputs`. If `outcomesA` and `outcomesB` differ at any case (using `compareOutcomes`, where two timeouts or two crashes of the same kind compare equal), add `{ functionName, reason }` to `excludedFunctions` and skip steps 3 and 4. The reason names the first differing case index.
3. Run `inputs` through patched CJS and patched ESM.
4. For each entry point and each case `i`, count one of: equal, mismatch (record details), or timeout case (record index and reason). If either the original or the patched outcome is a timeout at case `i`, the case counts as a Timeout_Case for that entry point and is not also counted as a mismatch.

After all functions are processed, the pipeline sets `functionsTotal` to the number of functions in the BehaviorSpec (M) and `functionsCompared` to `functionsTotal - excludedFunctions.length` (N), which equals `properties.length`. When `functionsCompared` is 0, the report generator adds the warning "No comparable functions: every function was excluded." to `warnings`.

`compareOutcomes` rules:

| Original | Patched | Result |
|---|---|---|
| `return a` | `return b` | equal iff `isDeepStrictEqual(decode(a), decode(b))` |
| `throw` name1 message1 | `throw` name2 message2 | equal iff names and messages are equal (stack ignored) |
| `crash` | `crash` | equal |
| `load-error` | `load-error` | equal |
| any other kind pair | | not equal (`mismatchKind: 'kind'`) |
| `timeout` on either side | | handled by the Prover as a Timeout_Case before calling `compareOutcomes` |

### Report Generator

```ts
export type Verdict = 'pass' | 'fail' | 'inconclusive';

export function buildReport(input: ReportInput): EquivalenceReport;           // computes verdict via computeVerdict
export function buildStoppedReport(input: StoppedInput): EquivalenceReport;   // verdict 'fail', stoppedAt set, functionsCompared 0
export function computeVerdict(r: Pick<EquivalenceReport, 'stoppedAt' | 'properties' | 'functionsCompared'>): Verdict;
export function toJson(report: EquivalenceReport): string;                    // JSON.stringify, 2-space indent
export function fromJson(text: string): EquivalenceReport;
export function toMarkdown(report: EquivalenceReport): string;                // includes "Functions compared: N of M"; always ends with the Disclaimer
export const DISCLAIMER = 'Random testing is evidence of equivalence, not formal proof.';
```

`computeVerdict` takes `stoppedAt`, `properties`, and `functionsCompared`, and applies these rules in order:

1. `'fail'` if `stoppedAt` is not null, or any `EntryPointResult` of any `PropertyResult` has a mismatch or a Timeout_Case.
2. Otherwise `'inconclusive'` if `functionsCompared === 0`.
3. Otherwise `'pass'`.

The verdict is always derived, never set independently. `toMarkdown` shows the line "Functions compared: N of M" near the verdict, followed by "Constructors were called with new: A, B" when `callStyles.construct` is non-empty. The CLI human summary adds "Called with new: N constructors" in the same case. For stopped reports, `functionsCompared` is 0, and `functionsTotal` is the function count from the BehaviorSpec if the Analyze step produced one, else 0.

### Scanner

```ts
export interface Scanner {
  scan(source: ManifestSource, options?: ScanOptions): Promise<ScanResult>;
}
export type ManifestSource =
  | { kind: 'path'; path: string }
  | { kind: 'content'; filename: string; content: string };   // used by the Dashboard upload
export interface ScanOptions { stalenessThresholdDays?: number; now?: Date; registry?: RegistryClient; concurrency?: number }

export function parseManifest(filename: string, content: string): ManifestDependency[];   // pure
export function classify(data: RegistryData, version: string, thresholdDays: number, now: Date): Pick<ScanEntry, 'status' | 'reasons' | 'lastPublish'>;  // pure
export class ManifestError extends Error { constructor(kind: 'missing' | 'invalid-json' | 'unsupported-name', public path: string); }

export interface RegistryClient {
  getPackument(name: string, timeoutMs: number): Promise<RegistryResult>;
}
export type RegistryResult =
  | { ok: true; data: RegistryData }
  | { ok: false; reason: 'timeout' | 'registry-error' | 'unparseable' };
export const REGISTRY_TIMEOUT_MS = 10_000;
export const DEFAULT_STALENESS_DAYS = 730;
```

Scanner behavior:

- `parseManifest` accepts only the file names `package.json` and `package-lock.json` (checked on the base name). For `package.json` it reads `dependencies`, `devDependencies`, and `optionalDependencies`. For `package-lock.json` it reads `packages` (lockfileVersion 2 and 3, skipping the root key `""`, taking the name from the entry `name` or the last `node_modules/` segment) and the nested `dependencies` tree (lockfileVersion 1 and 2). Entries are deduplicated by `name@version`.
- For `package.json`, a version range becomes a resolved version by choosing the highest published version that satisfies the range (`semver.maxSatisfying`). Ranges that cannot be resolved (git URLs, file paths, tags with no match) give status `unknown` with `unknownReason: 'unresolvable-version'`.
- `lastPublish` is the latest timestamp among the per-version entries of `time` (excluding `created` and `modified`).
- `classify` marks `deprecated` if `versions[version].deprecated` is a non-empty value, and `stale` if `now - lastPublish` is strictly more than the threshold in days. Status priority when both apply: `deprecated`, with `reasons: ['deprecated', 'stale']`.
- Registry requests use `AbortController` with the 10-second `REGISTRY_TIMEOUT_MS` and a concurrency limit of 8. A timeout, HTTP error, network error, or JSON parse failure produces `unknown` for that package and does not stop the scan.
- Duplicate registry requests for the same package name are avoided with an in-memory cache keyed by name.

### Resurrection Pipeline

```ts
export type StepName = 'analyze' | 'test' | 'patch' | 'prove';
export type StepStatus = 'pending' | 'running' | 'succeeded' | 'failed';

export type JobEvent =
  | { type: 'step'; step: StepName; status: StepStatus; reason?: string; at: string }
  | { type: 'done'; verdict: 'pass' | 'fail' | 'inconclusive'; reportPaths: { json: string; markdown: string } }
  | { type: 'error'; message: string };

export interface ResurrectOptions {
  packageSpec: string;            // 'name' or 'name@version'
  outDir: string;
  seed?: number;
  runs?: number;                  // default 100
  limits?: Partial<SandboxLimits>;
  onEvent?: (e: JobEvent) => void;
}
export interface ResurrectResult { report: EquivalenceReport; jobDir: string }

export function runResurrection(options: ResurrectOptions, deps?: PipelineDeps): Promise<ResurrectResult>;
export interface PipelineDeps { sandbox: Sandbox; packages: PackageSource; analyzer: Analyzer; testGenerator: TestGenerator; patcher: Patcher; prover: Prover; random: () => number; now: () => Date }
```

`runResurrection` is the only function that sequences the four steps. Each step emits `running`, then `succeeded` or `failed`. When a step fails, the later steps stay `pending`, a stopped report is written, and a final `done` event with verdict `fail` follows. A job whose Prove step succeeds but compares zero functions ends with a `done` event with verdict `inconclusive`. Unexpected exceptions are thrown to the caller (the CLI maps them to exit code 3), after a best-effort `error` event.

### CLI

```ts
export interface CliDeps {
  scan: Scanner['scan'];
  resurrect: typeof runResurrection;
  serve: (opts: { port: number; manifest?: string }) => Promise<void>;
  stdout: (text: string) => void;
  stderr: (text: string) => void;
}
export interface CliResult { exitCode: 0 | 1 | 2 | 3 }
export function runCli(argv: string[], deps: CliDeps): Promise<CliResult>;
export function exitCodeForScan(result: ScanResult): 0 | 1;
export function exitCodeForVerdict(verdict: 'pass' | 'fail' | 'inconclusive'): 0 | 1;
```

Commands:

```
reanimator scan <manifest> [--threshold <days>] [--json]
reanimator resurrect <package[@version]> [--seed <n>] [--runs <n>] [--out <dir>] [--json]
reanimator serve [--port <n>]                          (Stretch)
reanimator --help
```

| Situation | Exit code |
|---|---|
| `--help` | 0 |
| scan, no Flagged_Package (unknown-status packages do not count as flagged) | 0 |
| scan, at least one Flagged_Package | 1 |
| resurrect, verdict `pass` | 0 |
| resurrect, verdict `fail` (including stopped jobs) | 1 |
| resurrect, verdict `inconclusive` | 1 (no evidence of equivalence was produced, so the exit code is non-zero like `fail`) |
| unknown command, unknown option, invalid value (including non-npm package source) | 2, usage printed to stderr |
| internal error | 3, message on stderr |

Output rules: progress lines and the Sandbox warning go to standard error. With `--json`, standard output contains exactly one JSON document (the `ScanResult` or `EquivalenceReport`) and nothing else. Without `--json`, a human-readable summary goes to standard output. Validation of option values (positive integers for `--runs` and `--threshold`, integer for `--seed`) happens before any work starts.

### Local Web Server (Stretch)

```ts
export interface DashboardServer { port: number; close(): Promise<void> }
export function startServer(opts: { port: number; scanner: Scanner; resurrect: typeof runResurrection; webRoot: string }): Promise<DashboardServer>;
```

The server binds to `127.0.0.1` only. It allows one running job at a time.

| Route | Purpose |
|---|---|
| `GET /` and static files | Dashboard assets from `src/web` |
| `GET /api/health` | Liveness check used by the Dashboard |
| `POST /api/scan` | Body `{ filename, content, thresholdDays? }`; returns a `ScanResult` |
| `POST /api/jobs` | Body `{ package, seed?, runs? }`; returns `202 { jobId }`, or `409` if a job is running, or `400` for a non-npm source |
| `GET /api/jobs` | List of `JobSummary` values for the jobs started since the server started, newest first (Requirement 14) |
| `GET /api/jobs/:id` | Current `JobSnapshot` (step statuses, report when finished) |
| `GET /api/jobs/:id/events` | SSE stream of `JobEvent` |
| `GET /api/jobs/:id/report.json`, `report.md` | Report downloads with `Content-Disposition: attachment` |

```ts
export interface JobSnapshot { jobId: string; package: string; steps: Record<StepName, { status: StepStatus; reason?: string }>; report?: EquivalenceReport }   // extended in Dashboard Usability
```

SSE details: each event has an increasing `id`, and the server keeps the full event list per job so a reconnecting `EventSource` (which sends `Last-Event-ID`) receives the events it missed. The server sends `: keep-alive` comments every 15 seconds. Events are written to the response as soon as `onEvent` is called, with no batching, which meets the 1-second update target in Requirement 11.6.

### Dashboard (Stretch)

Views are selected by URL hash: `#/graveyard`, `#/progress/:jobId`, `#/report/:jobId`, plus `#/graveyard/new` (Requirement 14), which shows the Graveyard with the Resurrect_Form focused. A fixed navigation bar links to all three (Requirement 10.2).

```ts
// Pure view-model functions, unit and property tested without a browser
export function tombstonesFrom(scan: ScanResult): TombstoneView[];            // one per flagged entry
export function progressReducer(state: ProgressState, event: JobEvent): ProgressState;
export function reportView(report: EquivalenceReport): ReportView;

export interface TombstoneView { name: string; version: string; lastPublish: string; reasons: string[] }
export interface ReportView {
  verdictText: 'PASS' | 'FAIL' | 'INCONCLUSIVE';
  verdictClass: 'verdict-pass' | 'verdict-fail' | 'verdict-inconclusive';
  coverage: string;            // "Functions compared: N of M"
  rows: { property: string; cases: number; mismatches: number; timeouts: number; cjs: 'pass' | 'fail'; esm: 'pass' | 'fail' }[];
  excluded: { functionName: string; reason: string }[];
  disclaimer: string; downloads: { json: string; markdown: string };
}
```

Visual design:

- **Theme.** The Laboratory_Theme of Requirement 15 replaces the earlier purple Halloween palette. The tokens, type scale, and contrast table are in Dashboard Visual Design. The CSS custom property names `bg`, `panel`, `text`, `muted`, `accent`, `pass`, `fail`, `inconclusive`, and `on-accent` are kept, and a unit test computes the ratios from the stylesheet, including the amber pair.
- **Graveyard.** The specimen table: tombstone slabs with square corners (no rounded-top cards and no cross glyph), each with name, version, last publish date, and reason labels, and a "Resurrect" button on a flagged tombstone. An empty list shows "No dead packages were found." on an empty laboratory table.
- **Progress_View.** The run view of Dashboard Visual Design: the Assembly_Line in the header shows Analyze, Test, Patch, Prove, and Alive with the status as text (pending, running, succeeded, failed). A browser `EventSource` drives the view through `progressReducer`, and the failure reason shows under a failed step. On the `done` event the app navigates to the Report_View.
- **Report_View.** A large verdict badge with the text `PASS` (green), `FAIL` (red), or `INCONCLUSIVE` (amber), so color is not the only signal. The coverage line "Functions compared: N of M" appears directly under the badge. Below it: a table of properties with per-entry-point results, a list of excluded Non_Deterministic_Functions with reasons, the seed, the Disclaimer, and links to the JSON and Markdown downloads.
- **Motion.** All animation and transition rules are inside one `@media (prefers-reduced-motion: no-preference)` block and are driven by state attributes (see Motion rules). With reduced motion, the page renders statically.
- **Unreachable server.** `EventSource` `error` events and failed `fetch` calls show a banner: "The Reanimator server is unreachable." A periodic `GET /api/health` clears the banner when the server returns.

### Dashboard Usability (Stretch)
Requirement 14 extends the local web server and the Dashboard. The Scanner, Sandbox, Prover, report generator, and pipeline stay unchanged, so no new path runs package code. `src/server/jobs.ts` gains job summaries, `src/web/view-models.ts` gains pure functions, and `src/web/app.ts` gains the DOM wiring. All new logic that can be pure lives in `view-models.ts`.
#### Endpoints
| Route | Change |
|---|---|
| `GET /api/jobs` | New. Returns `JobSummary[]`, newest first (Requirements 14.15 to 14.17). Matched as the exact path `/api/jobs` before the `/api/jobs/` prefix route. Each summary of a finished job also carries `totals` (Report_Totals, Requirement 15.29). |
| `GET /api/jobs/:id` | `JobSnapshot` gains `startedAt`, `status`, `verdict`, and `error`. The Dashboard uses it to restore both the Progress_View and the Report_View (Requirements 14.21 to 14.24). Unknown ids, including ids from before a server restart, return `404 {"error":"Unknown job."}`. It also carries `logsDropped` (Requirement 16.11). |
| `POST /api/jobs` | Behavior unchanged: `202`, `400` for a non-npm source with the `UnsupportedSourceError` message, `400` for a bad `seed` or `runs`, `409` while a job runs, `413` for a large body. `parseJobRequest` is exported so Property 34 can test it. |
| `GET /api/jobs/:id/behavior-spec` | New (Requirement 15.19). Returns `{ functions: [{ name, parameterCount, moduleFormat }] }` from `behavior-spec.json` next to the report, for the Anatomy_Diagram. `404` until the job has finished. |
| `GET /api/jobs/:id/package.tgz` | Streams the recorded `<name>-<version>-reanimated.tgz` with `Content-Type: application/gzip`, `Content-Length` and `Content-Disposition: attachment; filename="<file>"`. Only the path stored in the job's deliverable is opened; no part of the URL is used as a path. `404 {"error": <reason>}` while running, after an error, for runs that stopped without patching (reason from `stoppedAt`), or when packing failed (`unavailableReason`). |
| `GET /api/jobs/:id/patch.diff` | Same rules for `patch.diff`, served as `text/x-diff; charset=utf-8`. |

`JobSnapshot.deliverable` is `null` while running, after an error and for stopped runs. Otherwise it is `{ tarball: { file, bytes } | null, diff: { file, bytes } | null, summary, packageRoot, typesCondition, unavailableReason?, downloads: { tarball, diff } }`, where `downloads` holds the two endpoint URLs (or `null` for a missing artifact). Absolute filesystem paths stay on the server. The report page shows a "Revived package" section above the Evidence downloads built from it.
`src/server/api-types.ts` holds the shared types (`JobStatus`, `JobSummary`, `JobSnapshot`) with no runtime code and no Node imports. `jobs.ts` re-exports them, and `src/web` imports them as types only, so the browser build compiles without pulling in server code.
Server behavior:
- `createJobRunner(resurrect, now = () => new Date())` records `startedAt` when a job is created. `now` is injectable for tests.
- A job's `status` is `running` until its terminal event. A `done` event makes it `finished`, and an `error` event makes it `error`.
- `verdict` is `report.verdict` for a finished job and `null` otherwise. The server never computes a verdict. The existing hold on the `done` event until `setReport` has run means a client never sees `finished` without a report.
- `JobRunner.list()` returns `[...jobs.values()].reverse().map(summary)`, which is newest first because `Map` keeps insertion order.
- The one-running-job rule and the SSE replay are unchanged.
- shortcut: the job map is unbounded and holds every event and report for the process lifetime. This is acceptable for a local single-user tool that runs one job at a time. Add eviction of old finished jobs if memory use becomes a problem.
#### View-model functions
All functions below are pure, live in `src/web/view-models.ts`, and import only types from other modules. A runtime import from outside `src/web` would fail in the browser, because the server serves only `dist/web`.
```ts
export const DETAIL_CAP = 10;           // Requirement 14.11
export const MAX_VALUE_LENGTH = 500;    // Requirement 14.14
export const SHORTENED_MARKER = '… [shortened]';
// Resurrect_Form (Requirements 14.1 to 14.8)
export function validateResurrectForm(fields: ResurrectFormFields): ResurrectFormResult;
export function isNpmPackageSpec(input: string): boolean;     // same rules as parsePackageSpec
// Mismatch details (Requirements 14.9 to 14.14)
export function formatWire(value: Wire, maxLength?: number): string;
export function formatOutcome(outcome: CallOutcome, maxLength?: number): string;
export function propertyDetails(property: PropertyResult, cap?: number): PropertyDetailView | null;
export function reportView(report: EquivalenceReport, jobId?: string): ReportView;   // adds details and stopNotice
// Job history and restore (Requirements 14.15 to 14.25)
export function historyView(summaries: JobSummary[]): HistoryItemView[];
export function progressFromSnapshot(snapshot: JobSnapshot): ProgressState;
export function reportAvailability(snapshot: JobSnapshot): ReportAvailability;
// Clearer states and errors (Requirements 14.26 to 14.39)
export function describeStop(stop: { step: StepName; reason: string }, packageSpec: string): StopNotice;
export function describeApiError(failure: ApiFailure, context: 'scan' | 'start' | 'load' | 'history'): ApiErrorNotice;
export function requestReducer(state: RequestState, action: RequestAction): RequestState;
export function controlsDisabled(state: RequestState): boolean;
export function busyMessage(state: RequestState): string | null;
```
Rules for each function:
- **`validateResurrectForm`** trims `packageSpec`. A blank spec gives "Enter a package name, for example left-pad or left-pad@1.3.0." A spec that fails `isNpmPackageSpec` gives "That is not an npm package name. Only npm packages (name or name@version) are supported in this version." `seed` is blank or matches `/^-?\d+$/` and is a safe integer. `runs` is blank or matches `/^\d+$/` and is a safe integer of at least 1. A blank optional field is left out of the request. The client accepts only safe integers. This is stricter than the server's `Number.isInteger`, so every value the form accepts is also accepted by the server (Requirement 14.6).
- **`isNpmPackageSpec`** repeats `NAME_PATTERN`, `VERSION_PATTERN`, and the split at the last `@` after position 0 from `package-source.ts`. Names must be lowercase. Because the two copies can drift, Property 34 compares them.
- **`formatWire`** turns a `Wire` value into display text without decoding it, because `decode` would need the codec at runtime. It writes `undefined`, `NaN`, `Infinity`, `-Infinity`, `-0`, `123n`, `[unserializable function]`, and `[oversize value, N bytes]` for the tagged forms, quoted strings, and JSON-like arrays and objects. An unknown tag prints as `[unknown value]`. The function never throws. Text longer than `maxLength` (default `MAX_VALUE_LENGTH`) is cut and `SHORTENED_MARKER` is appended.
- **`formatOutcome`** prints `return <value>`, `throw <name>: <message>`, `timeout (per-call)` or `timeout (overall)`, `crash (exit code N, signal S)`, and `load error: <message>`, each bounded like `formatWire`.
- **`propertyDetails`** merges `entryPoints.cjs` and `entryPoints.esm` records, orders them by `caseIndex` and then `cjs` before `esm`, and keeps the first `cap` (default `DETAIL_CAP`) of each kind. `mismatchesNotShown` is `property.mismatches` minus the number shown, and `timeoutsNotShown` is `property.timeouts` minus the number shown. Both therefore include records the Prover did not keep (Requirement 14.12). The function returns `null` for a property with no mismatches and no timeouts.
- **`reportView`** keeps every existing field and adds `details` (one `PropertyDetailView` per property that has mismatches or timeouts) and `stopNotice` (`describeStop` of `report.stoppedAt`, else `null`).
- **`historyView`** orders by `startedAt`, newest first, with the input order kept for equal times. Each item has `progressHref` `#/progress/<id>`, and `reportHref` `#/report/<id>` only when `status` is `finished`. The verdict text and class use the same tables as `reportView`, and are `null` unless the job is finished.
- **`progressFromSnapshot`** builds a `ProgressState` from `snapshot.steps`, `snapshot.verdict`, and `snapshot.error`.
- **`reportAvailability`** returns `ready` with the report when `snapshot.report` exists, `not-ready` with a message and the Progress_View link when the job is running, and `failed` with the error text when the job ended with an error and no report.
- **`describeStop`** and **`describeApiError`** follow the tables below.
- **`requestReducer`** keeps one boolean per request kind, `scan` and `start`. `begin` sets it and `end` clears it. `controlsDisabled` is true when either is set. `busyMessage` returns "Starting resurrection..." when `start` is set, else "Scanning..." when `scan` is set, else `null`.
`describeStop` mapping, checked in this order. The pipeline reason texts come from `NpmPackageNotFoundError`, `PackageNotFoundError`, `NoTestableExportsError`, and `patchStopReason`.
| Step | Reason matches | `kind` | Message |
|---|---|---|---|
| `analyze` | `/no testable exports/i` | `no-testable-exports` | "No testable exports were found in this package, so there is nothing to compare." |
| `analyze` | `/not found/i` | `package-not-found` | `Package "<name>" was not found in the npm registry. Check the spelling and the version.` |
| `patch` | `/already dual/i` | `no-patch-applied` | "No patch applied: the package already provides both CommonJS and ESM entry points." |
| any | anything else | `step-failed` | `Stopped at the <step> step: <reason>` |
`<name>` comes from `packageSpec` by removing a trailing `@version` (the `@` at position 0 of a scoped name is kept). shortcut: matching on phrases ties the Dashboard to the wording of pipeline reasons. If more stop kinds are needed, add a `code` to `stoppedAt` in the report schema instead of adding phrases.
`describeApiError` mapping:
| Failure | Context | `kind` | Message |
|---|---|---|---|
| `{ kind: 'network' }` | any | `unreachable` | "The Reanimator server is unreachable." |
| HTTP 409 | `start` | `job-running` | "A resurrection is already running. Wait for it to finish, or open it from the history list." |
| HTTP 400, message contains "only npm is supported" | `start` | `unsupported-source` | "Only npm packages are supported in this version." |
| HTTP 404 | `load` | `unknown-job` | "This job is not known to the server. Jobs are kept only until the server restarts." |
| HTTP 413 | `scan` | `too-large` | "The manifest file is too large to scan." |
| HTTP 400, any other message | any | `invalid-request` | the server message |
| any other status | any | `server-error` | `The server could not complete the request (status <n>).` |
#### Dashboard wiring (`src/web/app.ts`)
- **Routes.** `parseRoute` also accepts `#/graveyard/new`, and the graveyard route carries `focusForm: boolean`. The "Start a new resurrection" link uses `#/graveyard/new` and the app focuses the package field after rendering.
- **Graveyard layout.** The Resurrect_Form comes first, then the manifest scan control with its status line and the tombstones, then the History_List.
- **One start path.** A `submitJob(request: JobRequest)` function is the only code that sends `POST /api/jobs`. The tombstone "Resurrect" buttons call it with `{ package: spec }` and the Resurrect_Form calls it with the validated request. It dispatches `begin` and `end` on `requestReducer` around the request, shows `describeApiError` messages next to the control that was used, and on `202` sets the hash to `#/progress/<jobId>`.
- **Scan path.** `scanFile` dispatches `begin` and `end` for the `scan` request kind the same way. After a 409, the app fetches `GET /api/jobs` and links to the first job with status `running`.
- **In-flight state.** After every `requestReducer` change, a single `applyBusy` function sets `disabled` on the file input, every "Resurrect" button, and the form submit button from `controlsDisabled`, sets `aria-busy` on the Graveyard, and writes `busyMessage` into a `role="status"` element. The indicator always has visible text. Its spinner animation is defined only inside the `prefers-reduced-motion: no-preference` media query.
- **History_List.** It is loaded when the Graveyard is rendered and shows `historyView` items as a list. A failed request shows the `describeApiError` message for the `history` context, and the rest of the Graveyard keeps working.
- **Progress_View.** It fetches `GET /api/jobs/:id` first. A 404 shows the `unknown-job` notice with a link to the Graveyard. Otherwise the view renders `progressFromSnapshot`. It opens the `EventSource` only when the status is `running`, and the replayed events go through `progressReducer`. A failed step shows the Stop_Notice from `describeStop`, with the raw reason under it.
- **Report_View.** It fetches `GET /api/jobs/:id` and branches on `reportAvailability`. For a ready report it renders the existing content plus the Stop_Notice (when `stopNotice` is not `null`), and one collapsible `<details>` block per `PropertyDetailView` with a table of mismatches (function, entry point, case, input, Original_Version result, Patched_Version result), the timeout count and recorded timeouts, and "N more not shown" lines. It ends with the links "Back to Graveyard" (`#/graveyard`) and "Start a new resurrection" (`#/graveyard/new`), next to the download links.
- **Safe rendering.** All values are set through `textContent` by the existing `el` helper. `app.ts` never uses `innerHTML`, `outerHTML`, or `insertAdjacentHTML`, and a test scans the source for them.
- **Unreachable server.** `request` keeps its current behavior (banner and health poll). Each call site also shows the `unreachable` notice inline.

### Dashboard Visual Design (Stretch)
Requirement 15 replaces the look of the Dashboard and adds the instrument views. It changes no Scanner, Sandbox, Prover, or report logic. All new logic that can be pure lives in `src/web/view-models.ts` (state mappings, geometry, totals, filters, plate parsing, hashing), `src/web/svg/*.ts` turns those models into SVG node trees, and `src/web/components.ts` holds the DOM helpers. The only server changes are static asset serving (`src/server/static.ts`), `Report_Totals` in `GET /api/jobs`, `logsDropped` in the snapshot, and one read-only route for the Behavior_Spec summary.
#### Concept and layout
The Dashboard is a laboratory bench. The header is the Assembly_Line. The run view (`#/progress/:id` and `#/report/:id` share one layout) places the Apparatus in the center and one Instrument for each stage around it. The Graveyard is the "specimen table": the Resurrect_Form and the scan control sit on the table, tombstones are slabs, and the Ledger and the Specimen_Shelf are on the wall below. There is no row of KPI cards. Numbers live on gauges, the Ledger totals row, and the shelf labels.
Run view regions, in DOM order (which is also the keyboard order):
| Region | Content |
|---|---|
| `header.assembly-line` | Brand "Reanimator", the main navigation (`<a href="#/graveyard">`, `<a href="#/progress">`, `<a href="#/report">`, unchanged anchors), and the five stations with connectors |
| `main` | Skip-link target |
| `section.apparatus` | Apparatus SVG, its state text, charge, and discharge gauges |
| `section.instrument.analyze` | Microscope and Anatomy_Diagram, "Functions compared: N of M" gauge |
| `section.instrument.test` | Strip_Chart, gauges for Cases, Mismatches, Timeout_Cases |
| `section.instrument.patch` | Surgical table and the patch progress gauge |
| `section.instrument.prove` | Certificate |
| `section.details` | Properties table, excluded functions, mismatch details of Requirement 14, Stop_Notice, downloads, links |
| `section.log` | Log_View |
#### Design tokens
Every token is a CSS custom property on `:root` in `src/web/styles.css`. The names `bg`, `panel`, `text`, `muted`, `accent`, `pass`, `fail`, `inconclusive`, and `on-accent` are kept from the earlier stylesheet, so the existing contrast test (task 19.6), which reads those names, keeps working. `fail` now holds the Accessible_Text_Variant of crimson.
| Token | Value | Role |
|---|---|---|
| `--bg` | `#0b0b0a` | Page base |
| `--panel` | `#141412` | Panels, instruments |
| `--raised` | `#1c1a16` | Raised surfaces: table headers, buttons, log lines on hover |
| `--parchment-panel` | `#2a2418` | Dark parchment panels |
| `--parchment` | `#e6d8b5` | Primary text on dark; Certificate paper |
| `--ink` | `#2a2418` | Text on parchment |
| `--text` | `#e6d8b5` | Alias of parchment for text |
| `--muted` | `#c9b98f` | Secondary text (at least 7.9:1 on every dark background) |
| `--brass` | `#b08d57` | Frames, rivets, large text, icons |
| `--brass-dim` | `#8a6a3b` | Decorative borders and engraving lines only (3.08 to 3.94:1 on the dark backgrounds, never text) |
| `--brass-hi` | `#d9b872` | Headings accent, links, focus ring |
| `--accent` | `#d9b872` | Alias of brass highlight for links and primary buttons |
| `--on-accent` | `#0b0b0a` | Text on brass and highlight fills |
| `--phosphor` and `--pass` | `#6dff9c` | Success and active; glow only through an SVG filter or `drop-shadow`, never a gradient |
| `--amber` and `--inconclusive` | `#d99a3a` | Pending, warning, inconclusive |
| `--crimson` | `#a3202b` | Fill only (cracked glass, failed stamp, failed button); parchment text on it is 5.31:1 |
| `--fail` | `#e5707a` | Accessible_Text_Variant of crimson, for text and meaningful strokes |
| `--ink-pass` | `#1a3d28` | Verdict text on parchment, PASS |
| `--ink-fail` | `#7a1a22` | Verdict text on parchment, FAIL |
| `--ink-inconclusive` | `#6b4a12` | Verdict text on parchment, INCONCLUSIVE |
| `--focus` | `#d9b872` | Focus ring, 3px outline with 2px offset |
Token pairs and their ratios (computed with the WCAG relative luminance formula; the contrast test recomputes them from the stylesheet):
| Foreground | on `--bg` | on `--panel` | on `--raised` | on `--parchment-panel` | Use |
|---|---|---|---|---|---|
| `--text` (`#e6d8b5`) | 13.93 | 13.05 | 12.29 | 10.89 | Body text |
| `--muted` (`#c9b98f`) | 10.15 | 9.50 | 8.95 | 7.93 | Secondary text |
| `--brass-hi` (`#d9b872`) | 10.36 | 9.70 | 9.14 | 8.10 | Links, headings, focus ring |
| `--brass` (`#b08d57`) | 6.37 | 5.97 | 5.62 | 4.98 | Large and normal text, icons |
| `--pass` (`#6dff9c`) | 15.41 | 14.43 | 13.60 | 12.05 | Success text, glow |
| `--inconclusive` (`#d99a3a`) | 8.10 | 7.58 | 7.14 | 6.33 | Warning text |
| `--fail` (`#e5707a`) | 6.50 | 6.09 | 5.73 | 5.08 | Failure text and strokes |
| `--brass-dim` (`#8a6a3b`) | 3.94 | 3.69 | 3.48 | 3.08 | Non-text only (needs 3:1) |
| `--crimson` (`#a3202b`) | 2.62 | 2.46 | 2.32 | 2.05 | Fails as text and as a stroke, so it is a fill only |
| Fixed pairs | | | | | |
| `--ink` on `--parchment` | 10.89 | | | | Certificate text |
| `--ink-pass` on `--parchment` | 8.53 | | | | PASS on the Certificate |
| `--ink-fail` on `--parchment` | 7.43 | | | | FAIL on the Certificate |
| `--ink-inconclusive` on `--parchment` | 5.68 | | | | INCONCLUSIVE on the Certificate |
| `--on-accent` on `--brass-hi` / `--brass` / `--amber` / `--pass` | 10.36 / 6.37 / 8.10 / 15.41 | | | | Button and badge text |
| `--parchment` on `--crimson` | 5.31 | | | | Failed badge text |
The contrast test holds a list of `[foreground, background, minimum]` rows. Text rows use 4.5, and rows for large text, borders, the focus ring, and SVG strokes use 3. The test also asserts that every `color:` declaration in the stylesheet uses a token that appears in a text row, so a new color cannot skip the test.
#### Type scale and fonts
| Role | Family | Size and line height | Weight |
|---|---|---|---|
| Display (brand, run-view title) | Cormorant Garamond, then "IM Fell English", Georgia, serif | 2.441rem / 1.15 | 700 |
| H2 | Cormorant Garamond | 1.953rem / 1.2 | 700 |
| H3 | Cormorant Garamond | 1.563rem / 1.25 | 600 |
| H4 and engraved labels | IM Fell English, Georgia, serif | 1.25rem / 1.3 | 400 |
| Body | `system-ui, "Segoe UI", Roboto, "Helvetica Neue", sans-serif` | 1rem (16 px) / 1.6 | 400 |
| Small label | Body family | 0.8125rem (13 px) / 1.4, uppercase tracking allowed | 600 |
| Mono (package names, logs, terminal output, hashes) | "JetBrains Mono", ui-monospace, "Cascadia Code", Consolas, monospace | 0.875rem (14 px) / 1.5 | 400 and 700 |
The scale is a 1.25 ratio from 16 px. Large text for the 3:1 rule is 24 px or more, or 18.66 px or more in bold. Files under `src/web/assets/fonts/`: `CormorantGaramond-SemiBold.woff2`, `CormorantGaramond-Bold.woff2`, `IMFellEnglish-Regular.woff2`, `JetBrainsMono-Regular.woff2`, `JetBrainsMono-Bold.woff2` (Latin subsets, `font-display: swap`, `unicode-range` for Basic Latin and Latin-1), and `licenses/OFL-CormorantGaramond.txt`, `licenses/OFL-IMFellEnglish.txt`, `licenses/OFL-JetBrainsMono.txt` with the copyright line of each family. The body font is the system font stack, which needs no download and reads well at small sizes. The five files are expected to total less than 250 KiB.
#### Component library API (`src/web/components.ts`)
Each helper takes the `Document`, builds elements with `createElement` or `createElementNS`, sets text with `textContent`, and returns the element. CSS classes carry the look.
```ts
export function panel(doc: Document, opts: { title: string; headingLevel?: 2 | 3; riveted?: boolean; className?: string }, ...children: Node[]): HTMLElement; // .panel, optional .panel--parchment
export function gauge(doc: Document, opts: { label: string; value: number; max: number; unit?: string; tone?: 'brass' | 'pass' | 'warn' | 'fail' }): HTMLElement; // .gauge, SVG dial with needle, value text always visible
export function badge(doc: Document, text: string, tone: 'pass' | 'fail' | 'warn' | 'neutral'): HTMLElement; // .badge .badge--pass ...; text always present
export function button(doc: Document, opts: { label: string; onClick?: () => void; href?: string; tone?: 'primary' | 'quiet' | 'danger' }): HTMLElement; // .btn, a <button type="button"> or an <a>
export function dataTable(doc: Document, opts: { caption: string; columns: string[]; rows: string[][]; totals?: string[] }): HTMLElement; // .table inside a focusable, labelled scroll container
export function logView(doc: Document, opts: { lines: LogLineView[]; levels: LogLevel[]; steps: StepName[]; dropped: number }): HTMLElement; // .logview, role="log" aria-live="off", tabindex=0
export function svgEl(doc: Document, node: SvgNode): SVGElement; // renders a pure SvgNode tree
export interface SvgNode { tag: string; attrs?: Record<string, string | number>; text?: string; children?: SvgNode[] }
```
Rules: `.panel` has a 1px `--brass-dim` border plus a 2px `--brass` outer frame (as two borders, not a gradient), square corners, and four square rivets drawn with the `::before` and `::after` pseudo-elements and `box-shadow` copies (decorative, no extra DOM and no SVG, so a plain document can render it). `.btn` has a 44 px minimum target height, a 2px `--brass` border, and `border-radius` of 0. `:disabled` and `[aria-disabled]` use `--muted` text on `--raised` and keep 4.5:1. Tables use `th scope`, a `caption`, and zebra rows through `--raised`. Chamfers, where wanted, are drawn with `clip-path: polygon(...)` on decorative pseudo-elements only, so focus outlines are never clipped.
Style rules checked by a stylesheet test: no `gradient(`, no `backdrop-filter`, no `border-radius` above 4px (SVG circles are drawn in SVG, not with CSS), no emoji code points in `src/web/*.html`, `*.css`, or `*.ts`, no `outline: none` or `outline: 0` without a replacement focus style, and no `@import` or `url(` that points to another origin.
#### Pure models (`src/web/view-models.ts`)
All of these are pure, import only types, and are property tested.
```ts
export type StationState = 'idle' | 'active' | 'done' | 'failed' | 'lit' | 'cracked' | 'sputtering' | 'unlit';
export interface Station { id: StepName | 'alive'; label: string; state: StationState; statusText: string; connectorLit: boolean }
export function assemblyLine(progress: ProgressState, hasJob: boolean): Station[];            // five stations in order
export type AliveLamp = 'unlit' | 'lit' | 'cracked' | 'sputtering';
export function aliveLamp(progress: ProgressState, hasJob: boolean): AliveLamp;
export type ApparatusState = 'dormant' | 'charging' | 'discharging' | 'alive' | 'failed' | 'inconclusive';
export function apparatusState(progress: ProgressState, hasJob: boolean): ApparatusState;
export function arcsOn(state: ApparatusState): boolean;                                      // true for charging and discharging
export function patchProgress(step: StepState): { fraction: 0 | 0.5 | 1; stopped: boolean; label: string };
export function gaugeAngle(value: number, max: number, sweepDegrees?: number): number;       // clamped needle angle, default sweep 240
export function gaugeMax(value: number): number;                                              // smallest of 1, 2, 5, 10, 20, 50, ... that is at least value, minimum 10
export interface AnatomyPart { name: string; state: 'compared' | 'excluded' | 'unprobed'; reason?: string; parameterCount?: number }
export interface Anatomy { parts: AnatomyPart[]; total: number; compared: number; excluded: number; unprobed: number; coverage: string }
export function anatomyFrom(report: EquivalenceReport | null, spec?: SpecSummary): Anatomy;
export interface StripTick { index: number; functionName: string; result: 'pass' | 'fail'; x: number; y: number; peak: number; label: string }
export interface StripChart { width: number; height: number; baseline: number; ticks: StripTick[]; empty: boolean }
export function stripChart(properties: PropertyResult[], size?: { minWidth: number; height: number; spacing: number }): StripChart;
export interface LedgerTotals { jobs: number; passes: number; failures: number; inconclusive: number; errors: number; running: number; functionsCompared: number; functionsTotal: number; cases: number; mismatches: number; timeouts: number }
export function ledgerTotals(summaries: JobSummary[]): LedgerTotals;
export interface Jar { jobId: string; label: string; state: 'glow' | 'cracked' | 'dim' | 'warming'; verdictText: string; href: string }
export function shelfJars(summaries: JobSummary[], cap?: number): { jars: Jar[]; hidden: number };
export interface LogLineView { id: number; at: string; level: LogLevel; step: StepName; message: string }
export interface LogFilter { levels: ReadonlySet<LogLevel>; steps: ReadonlySet<StepName> }
export function logLines(events: JobEvent[]): LogLineView[];                                  // log events only, ids are SSE ids
export function filterLogs(lines: LogLineView[], filter: LogFilter): LogLineView[];
export interface Plate { id: string; slot: PlateSlot; file: string; title: string; alt: string; source: PlateSource; sourceUrl: string; creator: string; rights: string; attribution: string }
export function parsePlates(text: string): Plate[];                                          // never throws; invalid entries are dropped
export function sha256Hex(bytes: ArrayBuffer, subtle: Pick<SubtleCrypto, 'digest'>): Promise<string>;
```
Rules:
- **`apparatusState`** checks these rules in order, and the first match wins:
| # | Condition | State |
|---|---|---|
| 1 | `hasJob` is false | `dormant` |
| 2 | `progress.error` is set | `failed` |
| 3 | `progress.verdict === 'pass'` | `alive` |
| 4 | `progress.verdict === 'inconclusive'` | `inconclusive` |
| 5 | `progress.verdict === 'fail'` | `failed` |
| 6 | any step has status `failed` | `failed` |
| 7 | `steps.prove.status` is `running` or `succeeded` | `discharging` |
| 8 | otherwise (the job exists and has no verdict, no failure, and Prove has not started) | `charging` |
Rule 7 includes `succeeded` so the coil keeps discharging during the short time between the Prove step and the `done` event. `hasJob` is true when a job id is known. Arcs are drawn exactly in `charging` and `discharging`, which are the states in which a job is running (Requirement 15.42). A job restored from the server as already finished carries its `verdict` in the progress state (`progressFromSnapshot`), so it never shows `charging` or `discharging`.
- **`aliveLamp`**: the result of `apparatusState` mapped as `dormant`, `charging`, and `discharging` to `unlit`, `alive` to `lit`, `inconclusive` to `sputtering`, and `failed` to `cracked`. The Alive_Station and the Apparatus therefore never disagree, and the lamp is lit only for the verdict `pass`.
- **`assemblyLine`** returns five stations. For each step station, `state` is `idle`, `active`, `done`, or `failed` for status `pending`, `running`, `succeeded`, or `failed`, and `statusText` is the status word. `connectorLit` is true when the step before it has `succeeded`. The fifth station has the `aliveLamp` state (`unlit`, `lit`, `cracked`, `sputtering`) with `statusText` "Dormant", "Alive", "Failed", or "Inconclusive", and its connector is lit when Prove has `succeeded`.
- **`patchProgress`**: `pending` gives 0 and "Waiting"; `running` gives 0.5 and "Stitching"; `succeeded` gives 1 and "Stitched"; `failed` gives 0.5, `stopped: true`, and "Stopped".
- **`gaugeAngle`**: `clamp(value / max, 0, 1) * sweep - sweep / 2` degrees, with a non-finite value or a `max` of at most 0 giving the minimum angle. It is monotonic in `value`.
- **`anatomyFrom`**: `compared` parts are the distinct `functionName` values of `report.properties` in order, and `excluded` parts are `report.excludedFunctions` with their reasons. When `spec` (the Behavior_Spec summary) is present, every other spec function is an `unprobed` part and each part gets its `parameterCount`. When `spec` is absent, the report alone is used and `max(0, functionsTotal - compared - excluded)` unnamed `unprobed` parts are added, which are drawn as blank slots with the text "unnamed". `total` is `report.functionsTotal`, or the spec length when there is no report, or 0 with neither. `compared + excluded + unprobed` equals `total` whenever `total` is at least `compared + excluded`. The coverage text is the same "Functions compared: N of M" line as `reportView`. With no report and no spec, `parts` is empty.
- **`stripChart`**: one tick per property in order, `x = pad + (i + 0.5) * step` with `step = max(spacing, (width - 2 * pad) / n)`, and `width = max(minWidth, 2 * pad + n * spacing)`. `baseline = height * 0.6`. A pass tick has `y = baseline - peak` (an upward spike), and a fail tick has `y = baseline + peak` (a downward spike), where `peak = height * 0.3`. The label is `<functionName>: pass` or `<functionName>: fail` and, for a fail with mismatches or timeouts, includes the counts. `empty` is true with no properties (a flat trace and the text "No properties yet").
- **`ledgerTotals`**: `jobs` is the number of summaries. `passes`, `failures`, `inconclusive`, `errors`, and `running` count the summaries with verdict `pass`, verdict `fail`, verdict `inconclusive`, status `error`, and status `running`. The four counts for finished and errored jobs plus `running` sum to `jobs`. The other fields are sums of the `totals` of the finished summaries.
- **`shelfJars`**: one jar per summary, newest first, at most `cap` (default 24) jars, with `hidden` equal to the number left out. `state` is `glow` for verdict `pass`, `cracked` for verdict `fail` or status `error`, `dim` for `inconclusive`, `warming` for `running`. `href` is the report address for a finished job and the progress address otherwise.
- **`logLines` and `filterLogs`**: `filterLogs` keeps the lines whose level is in `filter.levels` and whose step is in `filter.steps`, in the input order, and an empty set shows nothing for that dimension. The default filter has every level and every step selected.
- **`parsePlates`**: parses `{ schemaVersion: 1, plates: [...] }`. It returns `[]` for missing, non-JSON, or wrong-shape input and drops an entry unless: `file` is a relative path of the form `plates/<name>.<svg|png|jpg|webp>` with no `..`, backslash, or scheme; `slot` is one of `analyze`, `test`, `patch`, `prove`, `apparatus`; `source` is `Wellcome Collection` or `Biodiversity Heritage Library`; `sourceUrl` is an `https` URL whose host is `wellcomecollection.org`, `biodiversitylibrary.org`, or a subdomain of one of them; `rights` is non-empty; and `title`, `alt`, `creator`, and `attribution` are non-empty strings. The first valid plate for a slot wins.
- **`sha256Hex`**: hashes the bytes with the injected `subtle` (the browser passes `crypto.subtle`) and returns 64 lowercase hex characters. The app computes it over `await response.arrayBuffer()` of `GET /api/jobs/:id/report.json`, which are the exact bytes of the download. These bytes are `toJson(report)` and have no trailing newline, unlike the file on disk. The Certificate says "SHA-256 of report.json (the downloaded file)". When `crypto.subtle` is missing or the call rejects, the Certificate shows "Hash unavailable in this browser."
#### Instrument specifications
Every Instrument is `<svg role="img" aria-labelledby="<id>-title <id>-desc" viewBox="...">` with a `<title>` and a `<desc>` that state the real values (for example "Test strip chart: 7 properties, 6 pass, 1 fail"), and decorative parts (rivets, tube glass, engraving lines) inside `<g aria-hidden="true">`. The same facts also appear as text in the surrounding panel, so a missing SVG loses nothing. Instruments use `currentColor` and token variables through CSS classes, not inline colors. Strokes that carry meaning use `--pass`, `--inconclusive`, `--fail`, or `--brass-hi` (3:1 or better on the panel).
Analyze: microscope and specimen slide (`src/web/svg/analyze.ts`, viewBox `0 0 360 240`).
| Element | Source value | Look |
|---|---|---|
| Slide with parts | `anatomyFrom(report, spec).parts` | One part for each function on a slide in a grid. A `compared` part is a solid brass-hi square with a check mark; an `excluded` part is a hatched (pattern lines) square with a diagonal bar and the text "excluded"; an `unprobed` part is an outlined square with the text "unprobed". Shapes differ, so color is not the only signal. Names are mono labels under the parts (shortened to 14 characters with the full name in a `<title>`). More than 24 parts show the first 24 and the text "+N more". |
| Coverage gauge | `anatomy.compared`, `anatomy.total` | Gauge "Functions compared" with text "N of M" |
| Lens glow | Analyze step status | `running`: lens ring in amber and `data-active="true"`. `succeeded`: brass-hi ring. `failed`: crimson fill with `--fail` stroke |
| No data | no report and no spec | An empty slide with the text "No specimen yet" |
Test: oscilloscope strip chart (`src/web/svg/test.ts`, viewBox from `stripChart().width` by 160).
| Element | Source value | Look |
|---|---|---|
| Trace | `stripChart(report.properties)` | A polyline through the baseline and each tick peak. A pass tick is an upward spike with a small filled circle in `--pass`. A fail tick is a downward spike with a cross in `--fail`. |
| Grid | none | Engraved graticule lines in `--brass-dim`, decorative |
| Tick labels | `tick.label` | Rotated mono text for at most 12 ticks, otherwise only an axis note and a list in the panel; the full list is always in the `<desc>` and in the properties table |
| Gauges | `ledger`-style sums of the one report | Cases, Mismatches, Timeouts for this report; `max` from `gaugeMax` |
| Screen state | Test step status | `running` without properties: a flat trace with `data-active="true"`; `failed`: the trace ends in a red flat line and the Stop_Notice appears in the panel |
Patch: surgical table (`src/web/svg/patch.ts`, viewBox `0 0 360 200`).
| Element | Source value | Look |
|---|---|---|
| Stitch seam | `patchProgress(steps.patch).fraction` | A seam of 12 stitch marks above a table: `round(fraction * 12)` are drawn stitched (brass-hi), the rest are open dashed marks |
| Progress gauge | the same fraction | Gauge "Patch" with the label of `patchProgress` |
| Needle | `data-state` of the Patch step | `running`: the stitching arm sits at the seam (`data-active="true"`); `failed`: the arm is raised and the open end is crimson |
Prove: sealed certificate (`src/web/svg/prove.ts`, viewBox `0 0 360 320`, with the text content also in HTML).
| Element | Source value | Look |
|---|---|---|
| Paper | none | Parchment rectangle with an engraved double border, ink text |
| Verdict | `reportView(report).verdictText` and `verdictClass` | Large text PASS, FAIL, or INCONCLUSIVE in `--ink-pass`, `--ink-fail`, or `--ink-inconclusive`, inside a circular wax seal drawn in SVG (crimson fill for FAIL, a darker brass fill for PASS, an amber fill for INCONCLUSIVE, each with ink text that meets 4.5:1) |
| Coverage | `reportView(report).coverage` | The "Functions compared: N of M" line |
| Seed | `report.seed`, `report.seedSource` | "Seed 42 (user)" in mono text |
| Cases | `report.casesPerProperty` | "Cases per property: N" |
| Disclaimer | `report.disclaimer` | Always present, below the seal, for every verdict and for stopped reports |
| Report_Hash | `sha256Hex` | Mono text in two lines of 32 characters, a label "SHA-256 of report.json (the downloaded file)", and the line "A hash of the report. It is not a digital signature." While computing: "Computing hash..." |
| Unsealed | no report yet (job running) | A blank certificate with the text "Not sealed yet" and no verdict |
Apparatus: Tesla coil (`src/web/svg/apparatus.ts`, viewBox `0 0 320 360`). The root is `<svg data-state="<ApparatusState>" data-arcs="on|off">`.
| `ApparatusState` | Coil and top electrode | Arcs | Vacuum tubes | Base gauges | Text |
|---|---|---|---|---|---|
| `dormant` | Dark brass, unlit | none | All dark | Needles at minimum | "Dormant. Waiting for a specimen." |
| `charging` | Brass-hi winding, electrode in amber | 2 short arcs, `data-arcs="on"` | Amber, flicker | Charge gauge at `fraction` of steps done (0 to 0.75) | "Charging. <step> is running." |
| `discharging` | Brass-hi winding, electrode white-hot in `--pass` | 5 long arcs, `data-arcs="on"` | Phosphor, flicker | Charge gauge full | "Discharging. Proving equivalence." |
| `alive` | Steady phosphor glow, `drop-shadow` on the electrode | none | Phosphor, steady | Charge gauge full, tone `pass` | "Alive. The patched package matched on every compared case." |
| `failed` | Cracked glass (crack path in `--fail`), crimson fill on the tube base | none | Dark, one cracked | Needles dropped to 0.25 with tone `fail` | "Failed. <reason or step>" |
| `inconclusive` | Dim amber, uneven | none | Amber, dim, slow flicker | Charge gauge at 0.5, tone `warn` | "Inconclusive. No functions were compared." when `functionsCompared` is 0, otherwise "Inconclusive." |
The charge gauge fraction while `charging` is `(number of succeeded steps among analyze, test, patch) / 4`. The two text columns come from the same state, so assistive technology reads the state without the picture. "Alive" is never drawn unless the Verdict is "pass" (Requirement 14.39).
Mapping of the five Instruments and the Apparatus to the data they show in each job phase:
| Phase | Apparatus | Analyze | Test | Patch | Prove |
|---|---|---|---|---|---|
| No job | dormant | "No specimen yet" | flat trace "No properties yet" | seam open, gauge 0 | "Not sealed yet" |
| Analyze running | charging | lens amber | flat trace | seam open | not sealed |
| Test running | charging | slide from the spec summary if available | trace active | seam open | not sealed |
| Patch running | charging | slide | trace | seam half done | not sealed |
| Prove running | discharging | slide | trace | seam done | not sealed |
| Finished, pass | alive | compared parts | pass ticks | seam done | sealed PASS |
| Finished, fail | failed | parts | fail ticks | seam done | sealed FAIL |
| Finished, inconclusive | inconclusive | excluded parts | pass ticks or empty | seam done | sealed INCONCLUSIVE |
| Stopped at a step | failed | per step | per step | stopped | sealed FAIL with Stop_Notice |
#### Ledger and Specimen_Shelf
- **Data.** `GET /api/jobs` returns `JobSummary[]` with `totals` (Report_Totals) for finished jobs. The Graveyard loads it once when rendered, and again after a job ends.
- **Ledger.** `dataTable` with columns Package_Spec (mono), Status, Verdict, Started, Links (progress link, report link when finished). The foot row shows `ledgerTotals`: jobs, passes, failures, functions compared (N of M), cases, mismatches, timeouts. Each row's link text names the job, for example "Open report for left-pad@1.3.0".
- **Specimen_Shelf.** A wooden-brass shelf SVG with `shelfJars` as `<a>` elements around jar glyphs. `glow`: a `--pass` outline with a glow filter and the text "PASS". `cracked`: `--fail` outline with a crack path and the text "FAIL" or "ERROR". `dim`: amber outline, no glow, "INCONCLUSIVE". `warming`: amber outline with `data-active="true"`, "RUNNING". The jar label (Package_Spec) is mono text under the jar, and the link name is "<Package_Spec>, <verdict text>".
- **Gauges on the shelf.** Three gauges at the shelf ends show passes, failures, and jobs from `ledgerTotals`. The totals are therefore on the machinery and on the shelf and not in a KPI row.
- **Charts.** The only charts are the Strip_Chart and, for the cases and mismatches series across jobs, an engraved-plate step line (`<polyline>` with `stroke-linejoin: miter`, graticule in `--brass-dim`) with the values also listed in the Ledger. There is no donut, pie, or area chart.
#### Log view
`logView` renders a `<div class="logview" role="log" aria-live="off" aria-label="Pipeline log" tabindex="0">` that holds one `<div class="logline" data-level data-step>` for each line, in this form: `<time> LEVEL step message`. The time is `HH:MM:SS` (UTC) from `at`, with the full ISO time in the `title`. A toolbar above the log has one `<input type="checkbox">` for each level and for each step, in a `<fieldset>` with a `<legend>`, so the filter works with the keyboard and screen readers. `aria-live="off"` keeps the log from reading every line aloud, and the line count is announced in a polite `role="status"` text ("42 of 57 lines shown").
- **Text only.** Messages are set through `textContent`. Level names appear as text (`INFO`, `WARN`, `ERROR`), and the level color is an addition (`--text`, `--inconclusive`, `--fail`).
- **Newest visible.** The view tracks "pinned" (the scroll position is within 8 px of the bottom). A new line scrolls to the bottom when pinned. When the user has scrolled up, the view stays and shows a "Jump to newest" button.
- **Sources.** A running job: the EventSource already used by the Progress_View. A finished job: the Log_View opens the same event stream, which replays the stored events and ends after the terminal event. A job whose snapshot says `logsDropped > 0` shows "N log lines were dropped."
- **Filters apply to rendering only.** The full list stays in memory (at most the Log_Cap plus the step events), so changing a filter is a pure `filterLogs` call.
#### Textures and plates
- **Paper grain.** An inline `<svg width="0" height="0">` in `index.html` defines `<filter id="grain">` (`feTurbulence` `baseFrequency="0.8"`, `numOctaves="2"`, then `feColorMatrix` to alpha 0.05). A fixed full-viewport `body::before` element at `z-index: -1` uses it. Because the grain is below the content layer and the flat token colors define the contrast, no text ever sits over a lower contrast than the Token_Pair table says.
- **Brushed metal.** `<filter id="brushed">` (`feTurbulence` `baseFrequency="0.004 0.7"`, then `feColorMatrix` to a faint luminance) applies to the header and panel frames only, on a decorative pseudo-element behind the content. Textures are static, so they cost one paint and need no reduced-motion rule.
- **Optional images.** Instead of an SVG filter, a texture may be a tile of at most 20 KiB under `src/web/assets/textures/`.
- **Plates.** At start, the Dashboard fetches `assets/plates/plates.json`. A 404, a network error, or `parsePlates(text).length === 0` leaves the hand-built SVG Instruments only. For each valid Plate it renders a `<figure class="plate">` next to the Instrument of its slot with an `<img src="assets/<file>" alt="<alt>" loading="lazy">` and a `<figcaption>` that shows `title`, `creator`, `source` (as a link to `sourceUrl`), `rights`, and `attribution`. The image is framed in the same brass frame and filtered with `grayscale(1) sepia(0.4)` through a CSS class so mixed sources look consistent. No plate is bundled by default. Because the plate is optional, no test depends on one.
Plate_Manifest schema (`src/web/assets/plates/plates.json`):
```json
{
  "schemaVersion": 1,
  "plates": [
    {
      "id": "wellcome-anatomy-1",
      "slot": "analyze",
      "file": "plates/anatomy-1.webp",
      "title": "Title of the plate",
      "alt": "Short description of what the engraving shows",
      "source": "Wellcome Collection",
      "sourceUrl": "https://wellcomecollection.org/works/<id>",
      "creator": "Name of the creator",
      "rights": "Public Domain Mark",
      "attribution": "Title, creator. Wellcome Collection. Public Domain Mark."
    }
  ]
}
```
#### Motion rules
Every animation reads a class or data attribute that the app sets from state. Nothing animates from time alone. All `@keyframes`, `animation`, `transition`, and `scroll-behavior: smooth` declarations are inside one block, `@media (prefers-reduced-motion: no-preference)`, and there is exactly one such block (the existing test reads the first one).
| Motion | Trigger (state source) | Effect | Duration | Reduced-motion look |
|---|---|---|---|---|
| Gauge needle | `--angle` custom property set from `gaugeAngle` | `transform: rotate(var(--angle))` transition | 600 ms ease-out | Needle at the final angle |
| Electrical arcs | `svg[data-arcs="on"] .arc` (Apparatus_State `charging` or `discharging`) | Dash offset animation of the arc paths | 400 ms steps, repeating | Arcs drawn static, still only while `data-arcs="on"` |
| Vacuum-tube flicker | `[data-state="charging"]`, `[data-state="discharging"]`, `[data-state="inconclusive"]` | Opacity keyframes with irregular steps | 1.6 s, at most 3 changes per second | Constant glow level of the state |
| Stage-to-stage connector | `.connector[data-lit]` flips | `stroke-dashoffset` transition fills the pipe | 400 ms | Connector lit at once |
| Alive lamp | `[data-lamp]` changes | `drop-shadow` and opacity transition | 500 ms | Final look at once |
| Warming up | `[aria-busy="true"] .tube` | Opacity ramp up and down | 1.6 s | A constant mid glow and the text |
No rotation animation exists (no spinner), nothing flashes more than 3 times per second, and arcs never run when `data-arcs="off"`. The stylesheet test finds every `animation`, `transition`, `@keyframes`, and `scroll-behavior` outside the media block, and the DOM test sets `data-arcs` from `apparatusState` for every state.
#### State designs
| State | Trigger | Design | Text |
|---|---|---|---|
| Empty | No scan result yet, no flagged package, empty Job_History, or no job selected | An empty laboratory table SVG: a bare table, a dark lamp, one empty rack. No ornaments that imply data. | "No dead packages were found." (after a scan with no flagged package, and also on first load, as today), "No jobs have run since the server started." (Requirement 14.20), "No job selected. Resurrect a package from the Graveyard." |
| Loading | `requestReducer` has `scan` or `start` set, a job snapshot is loading, or a report is loading | A warming machine: coil and tubes at a mid glow with a slow ramp (`aria-busy="true"`), controls disabled as in Requirement 14.28. No spinner. | "Scanning...", "Starting resurrection...", "Loading report..." in a `role="status"` element |
| Error | Server unreachable, API error, pipeline error, or a failed job | A failed experiment: a cracked flask SVG on the bench, crimson fill, a `--fail` title and message. The banner for an unreachable server is `role="alert"`. | The messages of `describeApiError` and `describeStop` (Requirements 14.29 to 14.35), and the error text of a job |
#### Responsive layout
| Breakpoint | Width | Layout |
|---|---|---|
| Mobile | below 640 px (works down to 320 px) | One column. Assembly_Line stacks vertically with each connector turned 90 degrees. Run view order: Apparatus, Analyze, Test, Patch, Prove, details, log. Tables and the log sit in a scroll container (`overflow-x: auto`, `tabindex="0"`, labelled), so the page itself never scrolls sideways. |
| Tablet | 640 px to 1023 px | Two columns. Assembly_Line in one row. Apparatus spans both columns, then Analyze and Test, then Patch and Prove. |
| Desktop | 1024 px and wider | Three columns: Analyze, Apparatus, Test in row one; Patch, and Prove spanning two columns in row two; details and log full width below. |
Layout uses CSS grid with `minmax(0, 1fr)`, `max-width: 1280px`, and `rem` units. Buttons and links in controls have a minimum target of 44 by 44 px. SVGs use `viewBox` with `width: 100%` and `height: auto`.
#### Accessibility
- **Contrast.** Every Token_Pair is tested (Property 44). Text never sits on a texture layer.
- **Focus.** `:focus-visible { outline: 3px solid var(--focus); outline-offset: 2px }` on every focusable element. `--focus` on `--bg`, `--panel`, and `--raised` is at least 9:1. The test fails when a rule removes an outline without a replacement.
- **Keyboard.** A "Skip to main content" link is the first focusable element and becomes visible on focus. Tab order follows the DOM order given above. Filters, jars, ledger links, and the "Jump to newest" button are native controls. The scroll containers have `tabindex="0"` and an `aria-label`, so keyboard users can scroll them.
- **Semantics.** One `h1` (brand). Each view has an `h2`. The Assembly_Line is an `<ol>` with `aria-label="Resurrection stages"` and `aria-current="step"` on the running station. Status changes go to a `role="status"` element. The failure banner is `role="alert"`.
- **SVG.** See Instrument specifications. Decorative layers are `aria-hidden="true"`, meaningful figures are `role="img"` with `<title>` and `<desc>` that carry the real values, and a text equivalent is always in the DOM.
- **Color is never the only signal.** Every state has a word (PASS, FAIL, INCONCLUSIVE, compared, excluded, unprobed), a shape, or both.
#### Static assets, serving, and build
`src/server/static.ts` holds one pure function and the content type table, and `serveStatic` in `server.ts` uses it:
```ts
export const ASSET_TYPES: Record<string, string> = {
  '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.json': 'application/json; charset=utf-8',
};
export const PAGE_TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8' };
export function resolveAsset(webRoot: string, requestPath: string): { file: string; type: string } | null;
```
`resolveAsset` returns `null` when: `decodeURIComponent` throws; the decoded path contains a NUL character or a backslash; any segment is `..` or `.`; the resolved file is not inside `path.resolve(webRoot) + path.sep`; the extension is not in `PAGE_TYPES` or `ASSET_TYPES`; or the extension is in `ASSET_TYPES` and the first path segment is not `assets`. The root path `/` maps to `index.html`. `serveStatic` answers `404` for `null`, reads the file as a `Buffer` (the current code reads text as UTF-8, which would corrupt binary files), and sends it with `Content-Type`, `Content-Length`, `Cache-Control: no-cache`, and `X-Content-Type-Options: nosniff`. Because `decodeURIComponent` is now inside `resolveAsset`, a malformed escape such as `%E0%A4%A` gives 404 and not 500.
`scripts/build.mjs` gains `cpSync("src/web/assets", "dist/web/assets", { recursive: true })` after the existing copies. `tsconfig.web.json` changes `include` from `src/web/*.ts` to `src/web/**/*.ts`, so `src/web/svg/*.ts` and `src/web/components.ts` compile to browser ES modules. Import specifiers in `src/web` keep the `.js` suffix. `index.html` links `styles.css`, defines the SVG filters, the skip link, the banner (with the existing text), and the navigation anchors in the existing exact form `<a href="#/graveyard">`, `<a href="#/progress">`, `<a href="#/report">`. `@font-face` rules in `styles.css` use `url("assets/fonts/<file>.woff2") format("woff2")`.
New read-only route: `GET /api/jobs/:id/behavior-spec` returns `{ functions: { name: string; parameterCount: number; moduleFormat: string }[] }` read from `behavior-spec.json` in the directory of the job report. The directory is the parent of `reportPaths.json` in the job's `done` event, so it is `404 { "error": "The behavior spec is not available yet." }` until the job finishes, and for a job that stopped before Analyze wrote it. The server builds the response from the parsed file and never returns the file path.
#### Compatibility with the existing Dashboard code and tests
| Existing code or test | Constraint kept | Change |
|---|---|---|
| `test/web/css-contrast.test.ts` | Reads `--bg`, `--panel`, `--text`, `--muted`, `--accent`, `--fail`, `--pass`, `--inconclusive`, `--on-accent` as 6-digit hex from `styles.css` | None. The names stay and every listed pair still passes with the new values. |
| `test/web/dashboard-dom.test.ts` (title, navigation, banner text in `index.html`) | `<title>` contains "Reanimator", the three exact anchors, the banner text | None |
| Same file, reduced-motion test | Everything with `animation:` or `@keyframes` is in the first `prefers-reduced-motion: no-preference` block | None. One block is kept, and it also holds transitions. |
| Same file, `fakeDocument` | It supplies only `getElementById` and `createElement` | The `svgEl` helper calls `createElementNS`. The test's `fakeDocument` gains `createElementNS` in the task that first renders an SVG. This is the only change to that file besides the structural changes that Requirement 14 already requires (tasks that extend the Report_View links). |
| `progressReducer` | Exhaustive `switch` on `event.type` | Gains `case 'log': return state` |
| `streamEvents` in `server.ts` and `apply` in `app.ts` | Both treat every event that is not `step` as terminal | Both change to treat only `done` and `error` as terminal |
| `progressLine` in `cli.ts` | Returns `undefined` for unknown types | None |
### Pipeline Log Events (Stretch)
Requirement 16 adds a log channel to the existing event stream. It is additive: no existing event changes, and a consumer that ignores `log` sees exactly the old stream.
#### Event shape
```ts
// src/pipeline/events.ts
export type LogLevel = 'info' | 'warn' | 'error';
export type JobEvent =
  | { type: 'step'; step: StepName; status: StepStatus; reason?: string; at: string }
  | { type: 'log'; step: StepName; level: LogLevel; message: string; at: string }
  | { type: 'done'; verdict: Verdict; reportPaths: { json: string; markdown: string } }
  | { type: 'error'; message: string };
```
`at` is `deps.now().toISOString()`, as for step events, so tests with a fixed clock get fixed times. Messages are one line of at most 300 characters. `src/pipeline/log-messages.ts` holds pure builders that take real values and return the message (and the level where it depends on the values), so each wording is unit tested without running a job. They share `oneLine(text, 300)`, which replaces runs of whitespace and control characters with one space and cuts at 300 characters with an ellipsis.
#### Emission points
`logEvent(run, step, level, message)` in `src/pipeline/pipeline.ts` mirrors `stepEvent` and calls `run.emit`. Existing emissions stay where they are, and every new call sits between the `running` event of its step and that step's final event.
| Step | Function in `pipeline.ts` | Real values | Level | Message built by (`log-messages.ts`) |
|---|---|---|---|---|
| analyze | `acquireOriginal`, after `deps.packages.acquire` | `acquired.name`, `acquired.version` | info | `acquiredMessage`: "Acquired left-pad@1.3.0 from the npm registry." |
| analyze | `analyzeStep`, after `analyzer.analyze` | `spec.functions.length`, first 10 names, `spec.moduleFormat` | info | `exportsMessage`: "Found 7 exported functions (commonjs): a, b, c, ... and 4 more." |
| test | `testStep`, after `generate` | `artifacts.propertyFiles.length`, `artifacts.generators.length`, `ctx.seed`, `ctx.runs` | info | `testsMessage`: "Generated 7 property tests and 5 input generators (seed 42, 100 cases each)." |
| test | `testStep`, when `compileDiagnostics` is not empty, before the `StopJob` | first diagnostic, count | error | `compileMessage` |
| patch | `patchStep`, when `status === 'patched'` | `summary.added.length`, `summary.modified.length`, `summary.removed.length` | info | `patchMessage`: "Patched: 2 files added, 1 modified, 0 removed." |
| patch | `patchStep`, otherwise | `patchStopReason(result)` | warn | `patchSkippedMessage`: "Patch not applied: <reason>" |
| prove | `proveStep`, after `prover.prove` | `result.excludedFunctions` (name, reason) | warn, one for each | `excludedMessage`: "Excluded parse from the comparison: results differed between two runs of the Original_Version." (the reason text is the recorded one) |
| prove | `proveStep`, after `prover.prove` | `functionsTotal`, `excludedFunctions.length` | info | `determinismMessage`: "Original determinism check: 6 of 7 functions are deterministic." |
| prove | `proveStep`, for each `result.properties` entry | `casesRun`, `mismatches`, `timeouts`, and the same three values for `entryPoints.cjs` and `entryPoints.esm` | info when `result` is `pass`, error otherwise | `propertyMessage`: "pad: 100 cases, 0 mismatches, 0 timeouts (CJS 100/0/0, ESM 100/0/0)." |
| prove | `proveStep`, after `buildReport` | `report.verdict`, `functionsCompared`, `functionsTotal` | info for pass, warn for inconclusive, error for fail | `verdictMessage`: "Verdict: pass. Functions compared: 6 of 7." |
| any | `runStep`, in the `catch` for a `StopJob`, before the `failed` step event | `e.step`, `e.reason` | error | `stopMessage`: "Stopped at patch: <reason>" |
`proveStep` has the data only after `prover.prove` returns (the Prover is unchanged, so per-property logs appear when the Prove step finishes its comparison and not Case by Case). The `Run` interface already carries `emit` and `deps.now`, so the new calls need no new dependency. A throwing listener cannot break a job, because `emit` already catches errors. The test step logs the compile diagnostic through `logEvent` before it throws `StopJob`, and the `stopMessage` then also logs the stop, so a compile stop shows two error lines (the diagnostic with its count, and the stop reason).
#### Compatibility
| Consumer | Behavior with log events |
|---|---|
| Existing `JobEvent` types | Unchanged in shape, content, and order. Property 49 and the pipeline tests remove `log` events and compare with the old expectations. |
| CLI (`progressLine` in `src/cli/cli.ts`) | Returns `undefined` for `log`, so nothing is printed. stdout, stderr, `--json`, and exit codes stay the same, which keeps `test/cli/*` unchanged. |
| `progressReducer` | `case 'log': return state` (the same object). |
| `JobImpl.push` in `src/server/jobs.ts` | Stores the event in `events` and notifies listeners. Only `step` updates `steps`, and `isTerminal` is unchanged. |
| SSE (`src/server/sse.ts`, `streamEvents` in `server.ts`) | `formatEvent` writes `event: log`. The stream ends only after `done` or `error` (the old code ended it on any non-`step` event). ids stay `events.length`, so `Last-Event-ID` replay works with logs in the list. |
| Dashboard (`app.ts`) | The `EventSource` also listens for `log`. A `log` event never closes the stream. |
| `server.test.ts` fakes | Fake `resurrect` functions emit no `log` events, so their expected id lists are unchanged. |
#### Cap and drop count
`LOG_CAP = 500` in `src/server/jobs.ts`. `JobImpl` keeps `logStored` and `logsDropped`. For each `log` event that arrives: when `logStored < LOG_CAP - 1`, the event is stored and delivered and `logStored` grows by one. When `logStored === LOG_CAP - 1`, the event is dropped and counted, and one `log` event with level `warn`, the step of the dropped event, and the message "Log limit of 500 lines reached. Later log lines are dropped." is stored and delivered as the 500th. After that, each `log` event only adds one to `logsDropped`. `step`, `done`, and `error` events are never dropped, and ids stay contiguous because dropped events are never appended. `JobSnapshot` gains `logsDropped: number` (0 when none). Memory per job is bounded by 500 log events of at most 300 message characters (about 150 KB) plus the few step and terminal events. The cap applies to the stored list and to the SSE stream alike.
## Data Models

### Manifest dependency and ScanResult

```ts
export interface ManifestDependency {
  name: string;
  /** Version range for package.json, resolved version for package-lock.json. */
  versionSpec: string;
  resolved: boolean;        // true when versionSpec is an exact resolved version
  field: 'dependencies' | 'devDependencies' | 'optionalDependencies' | 'lockfile';
}

export interface ScanEntry {
  name: string;
  resolvedVersion: string | null;          // null when it cannot be resolved
  lastPublish: string | null;              // ISO-8601, null when unknown
  status: 'ok' | 'deprecated' | 'stale' | 'unknown';
  reasons: Array<'deprecated' | 'stale'>;  // empty for ok and unknown
  unknownReason?: 'timeout' | 'registry-error' | 'unparseable' | 'unresolvable-version';
}

export interface ScanResult {
  manifestPath: string;
  scannedAt: string;                        // ISO-8601
  stalenessThresholdDays: number;
  dependencies: ScanEntry[];                // one per distinct name@version
  flaggedCount: number;                     // entries with status 'deprecated' or 'stale'
}

export interface RegistryData {
  name: string;
  versions: Record<string, { deprecated?: string }>;
  time: Record<string, string>;             // version -> ISO-8601, plus 'created' and 'modified'
}
```

### BehaviorSpec

```ts
export type TypeDescriptor =
  | { kind: 'string' } | { kind: 'number' } | { kind: 'boolean' } | { kind: 'null' }
  | { kind: 'array'; element: TypeDescriptor }
  | { kind: 'object'; properties: Record<string, TypeDescriptor> }
  | { kind: 'union'; members: TypeDescriptor[] }
  | { kind: 'literal'; value: string | number | boolean }
  | { kind: 'unknown' };

export interface TypedSlot {
  type: TypeDescriptor;
  provenance: 'declared' | 'inferred' | 'unknown';
}

export interface ExportedFunctionSpec {
  name: string;                               // 'default' for a module that is itself a function
  moduleFormat: 'commonjs' | 'esm';
  parameters: Array<{ name: string; slot: TypedSlot }>;
  returnType: TypedSlot;
  observedBehavior?: string;                  // short text, e.g. "returns the sum of two numbers"
  callStyle?: 'call' | 'construct';           // from the original's listExports during Analyze; absent in older specs means 'call'
}

export interface BehaviorSpec {
  schemaVersion: 1;
  package: { name: string; version: string };
  moduleFormat: 'commonjs' | 'esm';
  functions: ExportedFunctionSpec[];          // never empty; empty stops the job
}
```

### Generated test artifacts

```ts
export interface GeneratedArtifacts {
  generatorsFile: string;                         // <jobDir>/tests/generators.ts
  generators: Array<{ typeKey: string; exportName: string }>;   // one per distinct typeKey
  propertyFiles: Array<{ functionName: string; file: string; propertyName: string }>;  // one per function
  seed: number;
  compileDiagnostics: CompileDiagnostic[];        // empty on success
}
export interface CompileDiagnostic { file: string; line: number; message: string }
```

### PatchSummary

```ts
export type FileHashMap = Record<string, string>;     // relative path -> sha256

export interface PatchSummary {
  schemaVersion: 1;
  package: { name: string; version: string };
  added: string[];        // relative paths present only in Working_Copy
  modified: string[];     // relative paths whose hash changed
  /** Removed files must not occur; kept in the type so a violation is visible in the summary. */
  removed: string[];
}
```

### EquivalenceReport (JSON schema)

All fields are JSON-native: strings, finite numbers, booleans, arrays, objects, and `null`. There are no `undefined` fields, no `Date` objects, and values from package code are stored in `Wire` form. This is what makes the JSON round-trip property hold.

```ts
export type EntryPointName = 'cjs' | 'esm';

export interface MismatchRecord {
  functionName: string;
  caseIndex: number;
  entryPoint: EntryPointName;
  input: Wire[];                       // identical for original and patched
  originalResult: CallOutcomeJson;
  patchedResult: CallOutcomeJson;
}
export interface TimeoutRecord {
  functionName: string; caseIndex: number; entryPoint: EntryPointName;
  reason: 'per-call' | 'overall'; side: 'original' | 'patched';
}
export type CallOutcomeJson = CallOutcome;      // contains only JSON-native fields

export interface EntryPointResult {
  casesRun: number;
  mismatches: number;                  // total count
  timeouts: number;                    // total count
  result: 'pass' | 'fail';
  mismatchDetails: MismatchRecord[];   // at most 20 recorded, counts above remain exact
  timeoutDetails: TimeoutRecord[];     // at most 20 recorded
}

export interface PropertyResult {
  name: string;                        // e.g. "add: patched results equal original results"
  functionName: string;
  casesRun: number;                    // cases per entry point
  mismatches: number;                  // sum over cjs and esm
  timeouts: number;                    // sum over cjs and esm
  result: 'pass' | 'fail';
  entryPoints: { cjs: EntryPointResult; esm: EntryPointResult };
}

export interface FlakyExclusion { functionName: string; reason: string }

export interface EquivalenceReport {
  schemaVersion: 1;
  package: { name: string; version: string };
  generatedAt: string;                 // ISO-8601
  seed: number;
  seedSource: 'user' | 'generated';
  casesPerProperty: number;
  verdict: 'pass' | 'fail' | 'inconclusive';
  stoppedAt: null | { step: StepName; reason: string };
  functionsTotal: number;              // exported functions in the BehaviorSpec (M); 0 for a stopped report without a spec
  functionsCompared: number;           // functions actually compared (N), i.e. not excluded as flaky; 0 for a stopped report
  properties: PropertyResult[];        // empty when stoppedAt is set
  excludedFunctions: FlakyExclusion[];
  excludedNote: string;                // "Listed functions were excluded from the equivalence comparison." when non-empty list, else ""
  warnings: string[];                  // e.g. "No comparable functions: every function was excluded."
  disclaimer: string;                  // always DISCLAIMER
  callStyles?: { construct: string[] }; // functions called with `new`; present only when non-empty, older reports omit it
}
```

Example (abridged). One of two functions (`uuid`) was excluded as flaky, so `functionsTotal` is 2 and `functionsCompared` is 1:

```json
{
  "schemaVersion": 1,
  "package": { "name": "left-pad-ish", "version": "1.3.0" },
  "generatedAt": "2025-10-31T12:00:00.000Z",
  "seed": 1337,
  "seedSource": "user",
  "casesPerProperty": 100,
  "verdict": "pass",
  "stoppedAt": null,
  "functionsTotal": 2,
  "functionsCompared": 1,
  "properties": [
    {
      "name": "pad: patched results equal original results",
      "functionName": "pad",
      "casesRun": 100, "mismatches": 0, "timeouts": 0, "result": "pass",
      "entryPoints": {
        "cjs": { "casesRun": 100, "mismatches": 0, "timeouts": 0, "result": "pass", "mismatchDetails": [], "timeoutDetails": [] },
        "esm": { "casesRun": 100, "mismatches": 0, "timeouts": 0, "result": "pass", "mismatchDetails": [], "timeoutDetails": [] }
      }
    }
  ],
  "excludedFunctions": [{ "functionName": "uuid", "reason": "Results differed between two original runs at case 0." }],
  "excludedNote": "Listed functions were excluded from the equivalence comparison.",
  "warnings": [],
  "disclaimer": "Random testing is evidence of equivalence, not formal proof."
}
```

### Dashboard usability data shapes
Server and API types in `src/server/api-types.ts` (type-only):
```ts
export type JobStatus = 'running' | 'finished' | 'error';
export interface JobSummary {
  jobId: string;
  package: string;                  // Package_Spec as submitted, 'name' or 'name@version'
  status: JobStatus;
  verdict: Verdict | null;          // report.verdict when finished, otherwise null
  startedAt: string;                // ISO-8601
  totals: ReportTotals | null;      // Requirement 15.29: sums over the report of a finished job, otherwise null
}
export interface ReportTotals {
  functionsCompared: number; functionsTotal: number;
  cases: number;                    // sum of properties[].casesRun
  mismatches: number;               // sum of properties[].mismatches
  timeouts: number;                 // sum of properties[].timeouts
}
export interface JobSnapshot extends JobSummary {
  steps: Record<StepName, { status: StepStatus; reason?: string }>;
  error?: string;                   // message of the terminal error event, when status is 'error'
  report?: EquivalenceReport;       // present once the job finished
  logsDropped: number;              // Requirement 16.11: log events dropped after the Log_Cap, 0 when none
}
```
`GET /api/jobs` example (newest first):
```json
[
  { "jobId": "6d1f0c52-0b0e-4f3b-9d7a-2f5f9c6f0a11", "package": "left-pad@1.3.0", "status": "running", "verdict": null, "startedAt": "2025-10-31T12:05:00.000Z", "totals": null },
  { "jobId": "a3c9e1b8-77d4-4c0a-b0f2-91e5d3a8c2f4", "package": "uuid", "status": "finished", "verdict": "inconclusive", "startedAt": "2025-10-31T12:00:00.000Z", "totals": { "functionsCompared": 0, "functionsTotal": 1, "cases": 0, "mismatches": 0, "timeouts": 0 } }
]
```
The Equivalence_Report is unchanged. `MismatchRecord` and `TimeoutRecord` already carry every field that the Report_View needs (`functionName`, `caseIndex`, `entryPoint`, `input`, `originalResult`, `patchedResult`, and for timeouts `reason` and `side`), so Requirement 14.9 and 14.10 need no report or Prover change. Records are capped at `MAX_DETAIL_RECORDS` (20) per entry point while `mismatches` and `timeouts` stay exact, which is why the Report_View derives "not shown" from the counts.
View-model types in `src/web/view-models.ts`:
```ts
export interface ResurrectFormFields { packageSpec: string; seed: string; runs: string }   // raw input text
export interface JobRequest { package: string; seed?: number; runs?: number }               // POST /api/jobs body
export type ResurrectFormResult =
  | { ok: true; request: JobRequest }
  | { ok: false; errors: { packageSpec?: string; seed?: string; runs?: string } };
export interface MismatchView {
  functionName: string;
  entryPoint: 'CJS' | 'ESM';
  caseIndex: number;
  input: string;                    // formatWire of each argument, joined with ', '
  originalResult: string;           // formatOutcome
  patchedResult: string;
}
export interface TimeoutView {
  functionName: string;
  entryPoint: 'CJS' | 'ESM';
  caseIndex: number;
  side: 'Original_Version' | 'Patched_Version';
  reason: 'per-call' | 'overall';
}
export interface PropertyDetailView {
  functionName: string;
  mismatchCount: number;            // exact total
  mismatches: MismatchView[];       // at most the cap
  mismatchesNotShown: number;
  timeoutCount: number;             // exact total
  timeouts: TimeoutView[];          // at most the cap
  timeoutsNotShown: number;
}
export interface StopNotice {
  kind: 'package-not-found' | 'no-testable-exports' | 'no-patch-applied' | 'step-failed';
  title: string;
  message: string;
}
// ReportView gains two fields:
//   details: PropertyDetailView[];     // properties with at least one mismatch or timeout
//   stopNotice: StopNotice | null;     // non-null exactly when the report has stoppedAt
export interface HistoryItemView {
  jobId: string;
  package: string;
  statusText: 'Running' | 'Finished' | 'Error';
  verdictText: 'PASS' | 'FAIL' | 'INCONCLUSIVE' | null;
  verdictClass: 'verdict-pass' | 'verdict-fail' | 'verdict-inconclusive' | null;
  startedAt: string;
  progressHref: string;             // '#/progress/<id>'
  reportHref: string | null;        // '#/report/<id>' when finished
}
export type ReportAvailability =
  | { kind: 'ready'; report: EquivalenceReport }
  | { kind: 'not-ready'; message: string; progressHref: string }
  | { kind: 'failed'; message: string };
export type ApiFailure = { kind: 'network' } | { kind: 'http'; status: number; message: string };
export interface ApiErrorNotice {
  kind: 'unreachable' | 'job-running' | 'unsupported-source' | 'unknown-job' | 'too-large' | 'invalid-request' | 'server-error';
  message: string;
}
export interface RequestState { scan: boolean; start: boolean }
export type RequestAction = { type: 'begin' | 'end'; request: 'scan' | 'start' };
```
### Job output directory

```
<out>/<name>-<version>/
  original/                  npm install tree of the Original_Version (never modified)
    package.json             staging manifest written by PackageSource, not the package
    node_modules/<name>/     the Original_Version package root
  patched/                   Working_Copy: a copy of the install tree with the Patched_Version
    node_modules/<name>/     the Patched_Version package root (adds esm/index.mjs, rewrites package.json)
  behavior-spec.json
  tests/generators.ts
  tests/<function>.property.ts
  patch-summary.json         paths relative to patched/
  <name>-<version>-reanimated.tgz   npm pack of the patched package root (only after a successful Patch)
  patch.diff                 unified diff of the package root, original vs patched (only after a successful Patch)
  equivalence-report.json
  equivalence-report.md
```


## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Wire codec round-trip

*For any* value built from `undefined`, `null`, booleans, finite and non-finite numbers (including `NaN`, `Infinity`, and `-0`), bigints, strings, arrays, and plain objects (including objects with the key `"$t"`), `decode(JSON.parse(JSON.stringify(encode(value))))` is deeply strictly equal to `value`.

**Validates: Requirements 6.7, 6.8, 6.12**

### Property 2: Generated inputs conform to the declared type

*For any* `TypeDescriptor`, every value produced by `arbitraryFor(type)` satisfies that type's predicate (for example, a `string` descriptor yields strings and a `union` yields a value matching at least one member). When the descriptor is `unknown`, every value is JSON-compatible (`null`, boolean, number, string, array, or plain object of such values).

**Validates: Requirements 4.2, 4.3**

### Property 3: Seed determinism

*For any* function spec, seed, and run count, calling `sampleInputs(spec, seed, runs)` twice returns deeply equal input lists of length `runs`, and the encoded inputs sent to the Sandbox in two independent Resurrection_Jobs with the same seed, package version, and run count are identical.

**Validates: Requirements 6.1, 6.13**

### Property 4: Seed selection and recording

*For any* job options and any random source, the seed used to generate inputs equals `options.seed` when the user supplies one (with `seedSource: 'user'`), and otherwise equals a seed produced by `selectSeed` (a 32-bit integer, with `seedSource: 'generated'`). In both cases `report.seed` equals the seed used and `report.casesPerProperty` equals the run count used.

**Validates: Requirements 6.14, 8.1**

### Property 5: Identical inputs across all executions

*For any* BehaviorSpec, seed, and run count, the Prover sends the same ordered input list to all four executions of each non-excluded function (Original_Version run A, Original_Version run B, patched CJS_Entry_Point loaded as `cjs`, and patched ESM_Entry_Point loaded as `esm`), and the Original_Version is executed twice before any patched execution for that function.

**Validates: Requirements 6.4, 6.5, 6.9**

### Property 6: Outcome comparison semantics

*For any* two call outcomes, `compareOutcomes` is symmetric. Two returns are equal if and only if their decoded values are deeply strictly equal. Two throws are equal if and only if both `name` and `message` are equal, regardless of stack or other properties. A return compared with a throw is never equal. A `crash` is equal only to a `crash`, and a `load-error` is equal only to a `load-error`.

**Validates: Requirements 6.6, 6.7, 6.8**

### Property 7: Flaky functions are excluded and recorded

*For any* set of functions in which the Original_Version run A and run B outcomes differ for some case, the Prover excludes exactly those functions: each appears in `excludedFunctions` with a non-empty reason, no `PropertyResult` exists for it, and it contributes zero mismatches and zero timeouts. Every function whose two runs agree is not excluded. When the list is non-empty, `excludedNote` is non-empty and states that the listed functions were excluded from the equivalence comparison. In the resulting report, `functionsCompared` equals `functionsTotal` minus the number of excluded functions.

**Validates: Requirements 6.9, 6.10, 8.6, 8.11**

### Property 8: Case accounting and timeouts do not stop the run

*For any* run count `N` (the default 100 when none is supplied) and any placement of timeouts among the outcomes, every non-excluded property reports `casesRun = N` for each entry point, and each case is counted exactly once as a match, a Mismatch, or a Timeout_Case, so `matches + mismatches + timeouts = N` per entry point. A timeout at case `i` never prevents cases after `i` from being evaluated.

**Validates: Requirements 6.3, 6.6, 6.11, 8.1**

### Property 9: Faults are attributed to the correct entry point and recorded

*For any* injected fault set (mismatching outcomes at chosen case indices in the `cjs`, `esm`, or both entry points), the report's `EntryPointResult` for each entry point counts exactly the faults injected into it, and the other entry point's counts stay unchanged. Each mismatch has a `MismatchRecord` (up to the recording limit of 20) with the function name, the case index, the entry point, the input, the original result, and the patched result. Counts remain exact even when records are capped.

**Validates: Requirements 6.12, 8.4**

### Property 10: Verdict is pass only with compared functions and no failures

*For any* report content, `computeVerdict` returns `'fail'` if and only if `stoppedAt` is non-null or any property has a mismatch or timeout in the `cjs` or `esm` entry point. It returns `'inconclusive'` if and only if the result is not `'fail'` and `functionsCompared` is 0. It returns `'pass'` otherwise. Therefore `'pass'` implies `functionsCompared` is at least 1, with zero mismatches and zero timeouts. For non-stopped reports, `functionsCompared` equals `functionsTotal - excludedFunctions.length` and equals `properties.length`.

**Validates: Requirements 8.2, 8.3, 8.5, 8.6, 8.12**

### Property 11: Stopped jobs produce a fail report

*For any* step name and non-empty reason, `buildStoppedReport` returns a report with `verdict: 'fail'`, `stoppedAt` equal to that step and reason, `functionsCompared` equal to 0, and a non-empty `disclaimer`.

**Validates: Requirements 8.10**

### Property 12: Equivalence report JSON round-trip

*For any* valid `EquivalenceReport`, `fromJson(toJson(report))` is deeply equal to `report`.

**Validates: Requirements 8.9**

### Property 13: Disclaimer is always present

*For any* valid `EquivalenceReport` (passing, failing, inconclusive, or stopped), `report.disclaimer` equals the Disclaimer, `toJson(report)` contains it, `toMarkdown(report)` contains it, and `reportView(report).disclaimer` equals it.

**Validates: Requirements 8.7, 8.10, 12.5**

### Property 14: Behavior spec completeness

*For any* module source (with or without type declarations) that exports a known set of functions, the spec returned by `analyzeSource` lists exactly those function names, each with its parameter names in order, a return type slot, and a module format. Every slot has `provenance` `declared`, `inferred`, or `unknown`. A slot with no declaration and no inferable type has type `{ kind: 'unknown' }`. When no declarations exist, no slot has provenance `declared`.

**Validates: Requirements 3.3, 3.4, 3.5**

### Property 15: Behavior spec round-trip

*For any* valid `BehaviorSpec`, parsing the JSON text written to `behavior-spec.json` returns a spec deeply equal to the original.

**Validates: Requirements 3.8**

### Property 16: Test artifact completeness

*For any* valid `BehaviorSpec` and seed, the Test_Generator produces exactly one Property_Test file per exported function, exactly one generator export per distinct `typeKey` among all parameters, all files with a `.ts` extension inside the job output directory, and every Property_Test file contains the supplied seed.

**Validates: Requirements 4.1, 4.2, 4.4, 4.7**

### Property 17: Public export names are preserved

*For any* set of export names (including `default`), the module produced by `generateEsmWrapper(names, path)` exports exactly that set of names. *For any* two name sets, `diffExportNames(original, esm)` returns exactly the names in `original` that are not in `esm`, and a non-empty result makes the Patcher return `failed` with those names.

**Validates: Requirements 5.3, 5.7**

### Property 18: Patched package.json is a Dual_Package, and patching is idempotent in effect

*For any* CommonJS-only `package.json`, `patchPackageJson` returns a package.json whose root `exports["."]` has both an `import` and a `require` condition, so `isDualPackage` is true for the result. *For any* package.json for which `isDualPackage` is true, the Patcher returns `no-patch` with reason `already-dual` and writes no files.

**Validates: Requirements 5.2, 5.6**

### Property 19: No new dependencies

*For any* `package.json`, the sets of package names in `dependencies`, `devDependencies`, `peerDependencies`, and `optionalDependencies` of `patchPackageJson(pkgJson, main)` are each equal to the corresponding set of the input.

**Validates: Requirements 5.4**

### Property 20: Original is unchanged

*For any* installed package tree, after the Patch step completes (successfully or not), `hashTree(original)` equals the hash map taken before the step.

**Validates: Requirements 5.1, 5.8**

### Property 21: Patch summary matches the actual change

*For any* two file hash maps `before` and `after`, `diffTrees(before, after)` has `added` equal to the paths only in `after`, `modified` equal to the paths in both with different hashes, and `removed` equal to the paths only in `before`. In a real patch, `removed` is empty and `added` plus `modified` list every changed file in the Working_Copy.

**Validates: Requirements 5.5**

### Property 22: Manifest extraction and de-duplication

*For any* valid `package.json` object, `parseManifest` returns the names and ranges from `dependencies`, `devDependencies`, and `optionalDependencies`, and an empty list when none of those fields exist. *For any* valid `package-lock.json` of lockfileVersion 1, 2, or 3 built from a set of `(name, version)` pairs, it returns exactly that set of pairs. No `(name, version)` pair appears twice in the result, and a name with several distinct resolved versions appears once per version.

**Validates: Requirements 1.1, 1.2, 1.3, 1.6, 2.8**

### Property 23: Invalid manifests are rejected with the path

*For any* file path whose base name is not `package.json` or `package-lock.json`, the Scanner returns an error and does not read the file. *For any* path that does not exist, the error names the path. *For any* content that is not valid JSON, the error states the file is not valid JSON and names the path.

**Validates: Requirements 1.4, 1.5, 1.7**

### Property 24: Staleness and deprecation classification

*For any* registry data, resolved version, scan time, and optional threshold (default 730 days when absent), `classify` yields: `deprecated` in `reasons` if and only if the resolved version is marked deprecated; `stale` in `reasons` if and only if `scanTime - lastPublish` is strictly more than the threshold in days; both reasons when both hold; `status` `ok` when `reasons` is empty; and a single entry with `name`, `resolvedVersion`, `lastPublish`, `status`, and `reasons` populated.

**Validates: Requirements 2.1, 2.2, 2.3, 2.4, 2.7, 2.9**

### Property 25: Registry failures yield unknown and scanning continues

*For any* set of distinct packages and any assignment of registry results (success, timeout, error, or unparseable response) to each package, the scan result has one entry per distinct package, entries whose registry result was not a success have status `unknown`, and entries whose registry result was a success have the status given by Property 24.

**Validates: Requirements 2.5, 2.6**

### Property 26: Sandbox terminates runaway calls and the host continues

*For any* call sequence in which a chosen subset of calls never returns (synchronous loop or never-resolving promise) or calls `process.exit`, using scaled-down limits, the Sandbox returns one outcome per input in order, the hanging calls have `timeout` outcomes, the exiting calls have `crash` outcomes with their exit code, every other call has its normal outcome, no child process remains running, and the host process does not throw. When the overall limit is reached, all cases without an outcome are reported as `timeout` with reason `overall`.

**Validates: Requirements 7.2, 7.3, 7.6**

### Property 27: Output cap

*For any* sequence of output chunks and cap `C`, `CappedCollector` retains at most `C` bytes, the retained content equals the first `min(C, total)` bytes of the concatenated input, and `truncated` is true if and only if the total exceeds `C`.

**Validates: Requirements 7.4**

### Property 28: CLI exit codes

*For any* `ScanResult`, a successful `scan` exits 0 if `flaggedCount` is zero and 1 otherwise. *For any* `EquivalenceReport`, a successful `resurrect` exits 0 for `pass` and 1 for `fail` or `inconclusive`. *For any* argument list that is not a valid command and option combination, `runCli` writes usage to standard error and returns exit code 2 without calling any dependency. *For any* error thrown by a dependency, `runCli` writes the error message to standard error and returns exit code 3.

**Validates: Requirements 9.9, 9.10, 9.11, 9.12, 9.13, 9.14, 9.16**

### Property 29: CLI options reach the components

*For any* valid values of `--threshold`, `--seed`, `--runs`, and `--out`, `runCli` calls the scanner or pipeline with exactly those values in the matching option fields.

**Validates: Requirements 9.3, 9.4, 9.5, 9.6**

### Property 30: CLI output channels

*For any* valid invocation with `--json`, standard output contains exactly one JSON document and nothing else, and it parses to the `ScanResult` or `EquivalenceReport` returned by the dependency. *For any* valid `resurrect` invocation, with or without `--json`, standard error contains the Sandbox warning.

**Validates: Requirements 9.7, 9.8**

### Property 31: Only npm package sources are accepted

*For any* valid npm package name and optional semver version, `parsePackageSpec(formatPackageSpec(spec))` equals `spec`. *For any* string that uses a non-npm source form (`git:`, `git+https:`, `github:`, `file:`, `http:`, `https:`, or a path), `parsePackageSpec` throws `UnsupportedSourceError` whose message states that only npm is supported in this version.

**Validates: Requirements 13.3**

### Property 32: Progress reducer keeps four consistent steps

*For any* sequence of `step` events, `progressReducer` returns a state that always contains exactly the four steps `analyze`, `test`, `patch`, and `prove`, each with status `pending`, `running`, `succeeded`, or `failed`. The status of a step equals the status of the last event for that step (or `pending` if none), and a `failed` event stores its reason for display.

**Validates: Requirements 11.5, 11.7**

### Property 33: Graveyard and report view models show all required data

*For any* `ScanResult`, `tombstonesFrom` returns one tombstone per entry with `deprecated` or `stale` status, in order, each with the name, version, last publish date, and reasons of that entry. *For any* `EquivalenceReport`, `reportView` returns `PASS` with `verdict-pass` if the verdict is `pass`, `FAIL` with `verdict-fail` if the verdict is `fail`, and `INCONCLUSIVE` with `verdict-inconclusive` if the verdict is `inconclusive`. Its `coverage` text equals "Functions compared: N of M" built from the report's `functionsCompared` and `functionsTotal`. It has one row per property carrying its case, mismatch, and timeout counts and its `cjs` and `esm` results, and one `excluded` item per excluded function with its reason.

**Validates: Requirements 11.1, 11.2, 12.1, 12.2, 12.3, 12.4, 12.7, 12.8**

### Property 34: Resurrect form validation agrees with the server rules
*For any* strings `packageSpec`, `seed`, and `runs`, `validateResurrectForm` returns `ok: true` if and only if `parsePackageSpec(packageSpec)` does not throw, `seed` is blank or the decimal text of a safe integer, and `runs` is blank or the decimal text of a safe integer of at least 1. When `ok` is true, `request.package` equals the trimmed Package_Spec, `request.seed` and `request.runs` are present exactly when their fields were not blank and equal the parsed numbers, and the server's exported `parseJobRequest` accepts the request. When `ok` is false, `errors` holds a non-empty message for each invalid field and none for a valid field, and the message for a rejected Package_Spec states that only npm is supported.
**Validates: Requirements 14.2, 14.3, 14.4, 14.5, 14.6, 14.7**
### Property 35: Mismatch and timeout details are capped and complete
*For any* `PropertyResult` whose recorded details do not exceed its counts, and any cap, `propertyDetails` returns `null` when the property has no mismatches and no timeouts. Otherwise `mismatchCount` and `timeoutCount` equal the property counts, `mismatches.length` equals the smaller of the cap and the number of recorded mismatches, and `mismatchesNotShown` equals `property.mismatches` minus `mismatches.length`. The same holds for timeouts. The items shown are the first ones ordered by case index and then `cjs` before `esm`. Each `MismatchView` carries the function name, the entry point label `CJS` or `ESM`, the case index, and the formatted input, Original_Version result, and Patched_Version result of its record. Each `TimeoutView` carries the function name, entry point, case index, side, and reason of its record.
**Validates: Requirements 14.9, 14.10, 14.11, 14.12**
### Property 36: Values are shown as bounded text
*For any* `Wire` value, `CallOutcome`, and maximum length `L`, `formatWire` and `formatOutcome` return a string without throwing and return the same string for the same input. The result is the full text when the full text has at most `L` characters. Otherwise the result is the first `L` characters followed by `SHORTENED_MARKER`. Markup characters in values are kept as they are, because the DOM layer renders the string with `textContent`.
**Validates: Requirements 14.13, 14.14**
### Property 37: Job summaries reflect the job history
*For any* sequence of job starts against a fake `resurrect` function with scripted outcomes (a report with any verdict, a thrown error, or no result yet) and an injected clock, `JobRunner.list()` returns one `JobSummary` for each started job, newest first, with the job id, the Package_Spec, and the start time of that job. The status is `running` before a terminal event, `finished` after `done`, and `error` after `error`. The verdict equals the report verdict for a finished job and is `null` otherwise. The job snapshot carries the same `status`, `verdict`, and `startedAt`. A new runner returns an empty list.
**Validates: Requirements 14.15, 14.16, 14.17, 14.25**
### Property 38: History view model lists every job with correct links
*For any* list of `JobSummary` values, `historyView` returns one item per summary, ordered by `startedAt` with the newest first. Every item has `progressHref` equal to `#/progress/` plus the encoded job id. `reportHref` is non-null if and only if the status is `finished`, and `verdictText` is non-null if and only if the status is `finished`, using the same text as `reportView`. An empty list gives an empty result.
**Validates: Requirements 14.18, 14.19, 14.20**
### Property 39: A restored job matches the job as watched
*For any* sequence of step events followed by at most one terminal event, the snapshot of a job built by the runner from those events satisfies `progressFromSnapshot(snapshot)` deeply equal to the events folded with `progressReducer` from `initialProgress()`. Applying the same events again to the restored state leaves it unchanged. `reportAvailability` returns `ready` with the report if and only if the snapshot has a report, `not-ready` with a link to the Progress_View of the job when the status is `running`, and `failed` with the error text when the status is `error` and no report exists.
**Validates: Requirements 14.21, 14.22, 14.24**
### Property 40: Stop notices explain why a job stopped
*For any* step and non-empty reason, `describeStop` returns a notice with a non-empty title and message. For any package spec, the reasons that the pipeline writes for a missing package (`NpmPackageNotFoundError` and `PackageNotFoundError` messages) give kind `package-not-found` with a message that contains the package name. The `NoTestableExportsError` message gives `no-testable-exports`. The `patchStopReason` text for an already-dual package gives `no-patch-applied`, with a message that begins with "No patch applied". Any other step and reason give `step-failed`, with a title that names the step and a message that contains the reason.
**Validates: Requirements 14.32, 14.33, 14.34, 14.35**
### Property 41: API failures map to specific messages
*For any* failure and context, `describeApiError` returns a non-empty message. A network failure gives kind `unreachable` with exactly "The Reanimator server is unreachable.". HTTP 409 for `start` gives `job-running`. HTTP 400 for `start` whose server message contains "only npm is supported" gives `unsupported-source` with a message that states only npm packages are supported. HTTP 404 for `load` gives `unknown-job`. HTTP 400 with any other message gives `invalid-request` with the server message. Every other status gives `server-error`.
**Validates: Requirements 14.23, 14.29, 14.30, 14.31**
### Property 42: Controls are disabled exactly while a request is in flight
*For any* sequence of `begin` and `end` actions, `controlsDisabled` is true if and only if the `scan` or the `start` request has begun and not ended. `busyMessage` is "Starting resurrection..." when `start` is in flight, "Scanning..." when only `scan` is in flight, and `null` otherwise. A sequence in which every `begin` is followed by its `end` ends with the controls enabled, whether the request succeeded or failed.
**Validates: Requirements 14.26, 14.27, 14.28**
### Property 43: The Report_View never overstates the verdict
*For any* valid `EquivalenceReport` (passing, failing, inconclusive, or stopped), `reportView(report).verdictText` is `PASS` if and only if `report.verdict` is `pass`, and `PASS` implies `functionsCompared` of at least 1. The `disclaimer` equals the Disclaimer. `stopNotice` is non-null if and only if `stoppedAt` is non-null.
**Validates: Requirements 14.36, 14.38, 14.39**
### Property 44: Every Token_Pair meets its contrast ratio
*For any* row of the token pair table (a foreground token, a background token, and a minimum of 4.5 for text or 3 for large text, borders, focus rings, and meaningful strokes), the contrast ratio computed from the hex values in `styles.css` is at least the minimum. The `fail` token is the Accessible_Text_Variant, and the base `crimson` token appears in no text row. *For any* hex colors `a` and `b`, the ratio is at least 1, is symmetric, and equals 21 for black on white.
**Validates: Requirements 15.3, 15.4, 15.5, 15.6, 15.48**
### Property 45: Assembly_Line and Alive_Station follow the job state
*For any* `ProgressState` and `hasJob`, `assemblyLine` returns exactly five stations in the order Analyze, Test, Patch, Prove, Alive. The state and the text of each step station match the status of that step (`pending` as `idle`, `running` as `active`, `succeeded` as `done`, `failed` as `failed`). `aliveLamp` is `lit` if and only if the verdict is `pass` and no error is set, `sputtering` if and only if the verdict is `inconclusive` and no error is set, `cracked` if and only if `apparatusState` is `failed`, and `unlit` otherwise (no job, or a job that has no verdict, no failed step, and no error). A station connector is lit if and only if the step before it has `succeeded`.
**Validates: Requirements 15.14, 15.15, 15.16**
### Property 46: Apparatus state is a total function of the job state
*For any* `ProgressState` and `hasJob`, `apparatusState` returns exactly one of the six states by the first matching rule in the design table: `dormant` without a job, `failed` for an error, `alive` for verdict `pass`, `inconclusive` for verdict `inconclusive`, `failed` for verdict `fail` or a failed step, `discharging` when Prove is `running` or `succeeded`, and `charging` otherwise. It returns `alive` if and only if the verdict is `pass` and no error is set. `arcsOn(state)` is true if and only if the state is `charging` or `discharging`, so a restored finished job never shows arcs.
**Validates: Requirements 15.25, 15.26, 15.42**
### Property 47: The log filter keeps exactly the matching lines in order
*For any* list of `LogLineView` values and any filter, `filterLogs` returns exactly the lines whose level is in `filter.levels` and whose step is in `filter.steps`, in the input order, without changing a line. The default filter returns the input. An empty level set or an empty step set returns the empty list. Filtering twice with the same filter gives the same result. `logLines` returns only the `log` events of an event list, in order, with the ids that the SSE stream assigns (the 1-based position in the full event list).
**Validates: Requirements 15.33, 15.34**
### Property 48: The log cap bounds stored events and counts the rest
*For any* sequence of events that contains any number of `log` events mixed with `step` events and at most one terminal event, the job runner stores at most `LOG_CAP` `log` events. When more than `LOG_CAP - 1` log events arrive, the stored log events are the first `LOG_CAP - 1` of them followed by one `warn` notice, and `logsDropped` equals the number of log events that arrived minus `LOG_CAP - 1`. Every `step` and terminal event is stored. The event ids are the contiguous positions 1 to the number of stored events, and the job status and the step state are the same as for the sequence without `log` events. With fewer than `LOG_CAP` log events, nothing is dropped and `logsDropped` is 0.
**Validates: Requirements 16.10, 16.11, 16.12**
### Property 49: Log events never change step state or the event order
*For any* sequence of `step`, `done`, and `error` events, and any way of inserting `log` events into it, `progressReducer` returns a state deeply equal to the state for the sequence without the `log` events, and returns the same object for a `log` event. A job built by the job runner from the sequence with logs has the same `steps`, `status`, `verdict`, and terminal detection as a job built without them. Removing the `log` events from the events stored by the job runner returns the original sequence unchanged. The CLI `progressLine` returns `undefined` for every `log` event.
**Validates: Requirements 16.6, 16.7, 16.9, 16.10**
### Property 50: Log messages are built from real values and stay on one line
*For any* package names, versions, counts, function names, reasons, and verdicts, each builder in `log-messages.ts` returns a string of at most 300 characters without a newline or control character. The message contains the real values it was given (names, counts, and versions, shortened only by `oneLine`), and the level for a property is `info` if and only if the property result is `pass`, and for the verdict is `info` for `pass`, `warn` for `inconclusive`, and `error` for `fail`. The same input gives the same message.
**Validates: Requirements 16.2, 16.3, 16.5**
### Property 51: Strip chart geometry follows the real property results
*For any* list of `PropertyResult` values, `stripChart` returns one tick for each property in order, with `x` strictly increasing and inside `[0, width]`. A tick with result `pass` has `y` less than `baseline` (an upward spike), a tick with result `fail` has `y` greater than `baseline` (a downward spike), and `y` stays inside `[0, height]`. The number of `fail` ticks equals the number of properties with result `fail`. `empty` is true if and only if the list is empty, and `width` is at least `minWidth`.
**Validates: Requirements 15.20, 15.32**
### Property 52: The function anatomy accounts for every function in the report
*For any* valid `EquivalenceReport`, with or without a spec summary, `anatomyFrom` returns `compared` parts equal to the distinct `functionName` values of the properties, and `excluded` parts equal to the excluded functions with their reasons. The counts satisfy `compared + excluded + unprobed = total` when `total` is at least `compared + excluded`, and `total` equals `functionsTotal`. With a spec summary, every part has a name and every spec function appears exactly once. The coverage text equals the `reportView` coverage line. Each part has exactly one of the three states, so the shape and label are never ambiguous. For `null` without a spec, `parts` is empty and `total` is 0.
**Validates: Requirements 15.19, 15.32**
### Property 53: Ledger totals and the shelf equal the data totals
*For any* list of `JobSummary` values, `ledgerTotals.jobs` equals the list length. The counts `passes`, `failures`, `inconclusive`, `errors`, and `running` add up to `jobs`. The fields `functionsCompared`, `functionsTotal`, `cases`, `mismatches`, and `timeouts` equal the sums of the `totals` of the finished summaries, with null totals counted as zero. `shelfJars` returns `min(cap, length)` jars plus `hidden` equal to the rest, newest first, and each jar `state` is `glow` for `pass`, `cracked` for `fail` or `error`, `dim` for `inconclusive`, and `warming` for `running`. An empty list gives zero totals and no jars.
**Validates: Requirements 15.27, 15.28, 15.30, 15.32**
### Property 54: Report totals equal the report sums
*For any* valid `EquivalenceReport`, the server function `reportTotals(report)` returns `functionsCompared` and `functionsTotal` equal to the report fields, and `cases`, `mismatches`, and `timeouts` equal the sums of `casesRun`, `mismatches`, and `timeouts` over the properties. `JobRunner.list()` returns `totals` equal to `reportTotals` of the report for a finished job and `null` for a running job and for a job that ended with an error.
**Validates: Requirements 15.29, 15.32**
### Property 55: Gauge values are clamped and monotonic
*For any* finite `value` and `max` above 0, `gaugeAngle` is inside the sweep, is non-decreasing in `value`, and equals the minimum angle at 0 and the maximum angle at or above `max`. A non-finite `value`, or a `max` of at most 0, gives the minimum angle. `gaugeMax(value)` is at least `value` and at least 10, and is of the form 1, 2, or 5 times a power of ten. `patchProgress` returns the fractions 0, 0.5, 1, and 0.5 (with `stopped` true) for the statuses `pending`, `running`, `succeeded`, and `failed`.
**Validates: Requirements 15.21, 15.41**
### Property 56: Motion and style rules hold for every stylesheet
*For any* stylesheet text built from rules that contain `animation`, `transition`, `@keyframes`, or `scroll-behavior: smooth` placed inside or outside the single `@media (prefers-reduced-motion: no-preference)` block, the checker `cssViolations` reports exactly the declarations outside the block. It also reports every `gradient(`, `backdrop-filter`, `border-radius` above 4px, and emoji code point, and no other text. The shipped `styles.css` and `index.html` have no violation.
**Validates: Requirements 15.10, 15.11, 15.41, 15.43**
### Property 57: Asset paths resolve safely and with the right content type
*For any* request path, `resolveAsset` returns `null` when the decoded path has a `..` or `.` segment, a NUL, a backslash, or an invalid percent escape, when the resolved file is outside the web root, when the extension is unsupported, or when an asset extension is outside the `assets` folder. For every other path under `assets` with an extension of `.svg`, `.woff2`, `.png`, `.jpg`, `.jpeg`, `.webp`, or `.json`, it returns the file inside the web root and the content type of the design table. A `.json` path outside `assets` returns `null`. The result for `/` is `index.html`.
**Validates: Requirements 15.51, 15.52**
### Property 58: The Report_Hash is the SHA-256 of the exact bytes
*For any* byte array, `sha256Hex(bytes, crypto.subtle)` equals the lowercase hexadecimal `createHash('sha256')` digest of the same bytes, has 64 characters, and is the same for the same bytes. A different byte array gives a different hash. `sha256Hex` rejects when `subtle.digest` rejects, and the caller then shows "Hash unavailable in this browser." and no value.
**Validates: Requirements 15.22, 15.23, 15.24**
### Property 59: Plate manifests are validated and never break the Dashboard
*For any* text, `parsePlates` does not throw. For any valid manifest, it returns the plates with their source, attribution, and rights unchanged, at most one for each slot, and only for the allowed sources and hosts. It drops an entry whose `file` has `..`, a backslash, a scheme, or an unsupported extension, whose `sourceUrl` is not an `https` URL on an allowed host, or that lacks the attribution, rights, or alt text. A missing, invalid, or empty manifest gives an empty list, which means the hand-built SVG Instruments are used.
**Validates: Requirements 15.38, 15.39, 15.40**
### Reflection on the Prework Analysis

The prework analysis produced more candidate properties than are worth keeping. These were removed or merged:

- Separate properties for 2.1, 2.2, 2.4, 2.7, and 2.9 became one classification property (Property 24), because one generator of registry data and thresholds checks all of them.
- 9.9 to 9.12 became one exit-code property (Property 28). 9.3 to 9.6 became one pass-through property (Property 29).
- 6.1 is implied by Property 3 (seed determinism). 6.5 and 6.9 are folded into Property 5, because all four executions are checked from one recorded plan.
- 8.2, 8.3, and 8.5 are one if-and-only-if (Property 10). It also covers "a mismatch in either entry point implies fail" and the `inconclusive` rule, so no separate property exists for them.
- 8.4 is merged with 6.12 (Property 9), since attribution to an entry point and the mismatch record are tested by the same fault injection.
- 7.2, 7.3, and 7.6 became one Sandbox termination property (Property 26).
- 5.1 and 5.8 are one property (Property 20). 5.2 and 5.6 are one property (Property 18) because re-patching a patched package is the natural "already dual" case.
- 12.1 to 12.5 are folded into the view-model property (Property 33) and the disclaimer property (Property 13).
- Criteria without a property: 2.3, 3.1, 3.2, 3.6, 3.7, 4.5, 4.6, 6.2, 7.1, 7.5, 7.8, 8.8, 9.1, 9.2, 9.15, 10.x, 11.3, 11.4, 11.6, 11.8, and 12.6 are example, integration, or smoke tests. 7.7, 13.1, 13.2, 13.4, and 13.5 are design or architecture statements with no computable property.

- Requirement 14 criteria without a property: 14.1, 14.8, 14.37 and the DOM parts of 14.13, 14.18 to 14.24, and 14.26 to 14.28 are example tests. 14.25 is a stated limit, and Property 37 checks that a new runner starts with an empty history. 14.2 to 14.7 share Property 34, 14.9 to 14.12 share Property 35, and 14.32 to 14.35 share Property 40.
- Requirement 15 criteria without a property: the look-only criteria 15.1, 15.2, 15.7 to 15.9, 15.12, 15.13, 15.17 to 15.19 (shapes and labels), 15.35 to 15.37, 15.44 to 15.47, 15.49, 15.50, and 15.53 to 15.54 are example, DOM, stylesheet, or build checks, and the manual check in a real browser. 15.3 to 15.6 and 15.48 share Property 44. 15.10, 15.11, 15.41, and 15.43 share Property 56. 15.14 to 15.16 share Property 45. 15.25, 15.26, and 15.42 share Property 46. 15.51 and 15.52 share Property 57.
- Requirement 16 criteria without a property: 16.1, 16.2, 16.4, 16.8, 16.13, and 16.14 are pipeline, server, CLI, and DOM example tests with fakes. 16.2, 16.3, and 16.5 share Property 50 for the wording and levels. 16.6, 16.7, 16.9, and 16.10 share Property 49. 16.10 to 16.12 share Property 48.
## Error Handling

| Condition | Detection | Behavior | CLI exit code |
|---|---|---|---|
| Manifest file missing | `fs` read fails with `ENOENT` | `ManifestError('missing', path)` naming the path | 3 |
| Manifest not valid JSON | `JSON.parse` throws | `ManifestError('invalid-json', path)` | 3 |
| Manifest file name not allowed | Base name check | `ManifestError('unsupported-name', path)` | 2 |
| Registry timeout, HTTP error, bad JSON | `AbortController`, status, parse | Entry gets status `unknown` with `unknownReason`; scan continues | 0 or 1, from flagged entries |
| Version range cannot be resolved | `semver.maxSatisfying` returns `null` | Entry gets status `unknown` with `unresolvable-version` | as above |
| Package not found (Analyze) | npm `E404` or registry 404 | Stopped report: step `analyze`, reason "package `<name>` not found" | 1 |
| No exported functions (Analyze) | Empty function list | Stopped report: step `analyze`, reason "no testable exports found" | 1 |
| Package has install or load failure | npm exit code non-zero, `load-error` outcome | Stopped report for Analyze; for a patched target, every case becomes a Mismatch | 1 |
| Generated TypeScript does not compile | `checkCompiles` diagnostics | Stopped report: step `test`, reason with file name and compiler message | 1 |
| Already a Dual_Package | `isDualPackage` | Stopped report: step `patch`, reason "no patch applied: package already provides both entry points" | 1 |
| ESM entry lacks export names | `diffExportNames` non-empty | Stopped report: step `patch`, reason listing the missing names | 1 |
| ESM-only or unsupported format | `unsupported-format` result | Stopped report: step `patch`, reason with detail | 1 |
| Every function excluded as flaky | `functionsCompared === 0` after Prove | Report with verdict `inconclusive` and a warning; not a stopped report | 1 |
| Original changed during patch | Hash comparison differs | Internal error (a Reanimator bug); job aborts | 3 |
| Child exceeds per-call limit | Parent watchdog | Case outcome `timeout/per-call`; child is killed and respawned | n/a |
| Child exceeds overall limit | Overall timer | Remaining cases `timeout/overall`; child killed | n/a |
| Child exits unexpectedly | `exit` event | Case outcome `crash` with code and signal; respawn | n/a |
| Output exceeds 1 MiB | `CappedCollector` | Extra bytes discarded, `outputTruncated: true` | n/a |
| Non-npm package source | `parsePackageSpec` | `UnsupportedSourceError`: "only npm is supported in this version" | 2 |
| Unknown command, option, or bad value | `parseArgs` throws or validation fails | Usage on stderr | 2 |
| Unexpected exception | Top-level `catch` in `runCli` | Message on stderr (stack with `DEBUG=reanimator`) | 3 |
| Dashboard cannot reach server | `EventSource` error, failed fetch | Banner: "The Reanimator server is unreachable." Health poll clears it | n/a |
| Second job started while one runs | Server job lock | HTTP 409 with message | n/a |
| Report cannot be written | `fs` error | Internal error; the report text is still printed to stderr when possible | 3 |
| Resurrect_Form field invalid | `validateResurrectForm` returns `errors` | Message next to the field, no request sent | n/a |
| Job start answered 409 | HTTP status | Message that a resurrection is already running, with a link to the running job found through `GET /api/jobs` | n/a |
| Job start answered 400 for a non-npm source | HTTP 400 with "only npm is supported" | "Only npm packages are supported in this version." | n/a |
| Dashboard request fails (network) | `fetch` rejects | Inline "The Reanimator server is unreachable." next to the control, plus the banner and health poll | n/a |
| Unknown job id on reload | `GET /api/jobs/:id` returns 404 | Message that the job is unknown and jobs are kept only until the server restarts, with a link to the Graveyard | n/a |
| Report opened while the job runs | Snapshot has no report and status `running` | "The report is not ready" message with a link to the Progress_View | n/a |
| Job ended with an error and no report | Snapshot status `error` | Message with the error text and a link to the Graveyard | n/a |
| History request fails | `GET /api/jobs` fails or returns an error | The History_List shows the `describeApiError` message; the rest of the Graveyard keeps working | n/a |
| Job stopped: package not found, no testable exports, or already dual | `describeStop` on the stop step and reason | Stop_Notice in the Progress_View and Report_View; the Verdict stays `fail` and the Disclaimer stays visible. For an already-dual or ESM-only stop, `displayVerdict` returns `no-patch`: the banner stamp, the certificate field and seal, the ledger badge and the shelf jar read "NO PATCH NEEDED" in parchment (not crimson), and the Stop_Notice adds that the report records verdict fail. `JobSummary.stoppedAt` carries the stop to the ledger. On the Progress_View the same stops are drawn as settled, not failed: the stage card (`stageCardFor`) and gravestone (`settled`, no crack or skull), the stop block (`run-stop`, role `status`, an intact stoppered flask, "No patch needed: …"), the Details step, and the Apparatus (state `settled`, nameplate "No patch needed", the Patch tube without skull or crack). The Functions compared gauge of such a report is `settled` (parchment), not red. Every other stop keeps the failure style | 1 (CLI unchanged) |
| Mismatch value is large or contains markup | `formatWire` and `textContent` | Value shortened at 500 characters and shown as text, never as HTML | n/a |

| Asset path escapes the web root, has a bad percent escape, a NUL, or a backslash, or has an unsupported type | `resolveAsset` returns `null` | `404`, never `500` | n/a |
| Font file or plate image fails to load | Browser load error | System font fallback; the plate is omitted; the Dashboard stays complete | n/a |
| Plate manifest missing, invalid, or empty | `parsePlates` returns no plates | Hand-built SVG Instruments only | n/a |
| Report_Hash cannot be computed | `crypto.subtle` missing or `digest` rejects | The Certificate shows "Hash unavailable in this browser." | n/a |
| Behavior_Spec summary not available | `GET /api/jobs/:id/behavior-spec` answers `404` | The Anatomy_Diagram uses the report alone and draws unnamed slots for unlisted functions | n/a |
| More than 500 log events in one job | `JobImpl.push` | A `warn` notice is stored as the last log event and `logsDropped` counts the rest; step and terminal events are kept | n/a |
| A log event listener throws | The existing `emit` try and catch | Ignored; the job continues | n/a |
Stopped jobs always reach the report generator, so a stopped job produces both a JSON and a Markdown report with verdict `fail`, the stopped step, the reason, and the Disclaimer.

## Testing Strategy

### Applicability of Property-Based Testing

PBT applies to the core of Reanimator: the codec, input generation, comparison, verdict, report serialization, scanner classification, manifest parsing, patch generation, argument handling, and the dashboard view models. These are pure or near-pure functions with large input spaces. PBT does not apply to the following areas, which use example-based and integration tests instead:

- The real npm registry and real `npm install` (external services). Tests inject `RegistryClient` and `PackageSource` fakes, and one optional network test runs when `REANIMATOR_NETWORK_TESTS=1`.
- HTML and CSS rendering, theme colors, reduced motion, and the navigation layout. These use DOM example tests, a CSS contrast check, and the stylesheet rule checker. The SVG Instruments are checked through their pure models (Properties 44 to 59) and example tests of the `SvgNode` trees, and the look is reviewed in the screenshots of the checkpoints.
- Architecture constraints (13.4, 13.5): a unit test asserts that `cli` and `server` import `runResurrection` and `scan` from the same modules and import no step module directly.

### Tooling

- **Test runner:** Vitest.
- **Property-based testing library:** [fast-check](https://fast-check.dev/). No property-based testing is implemented from scratch.
- **Configuration:** each property test uses `fc.assert(fc.property(...), { numRuns: 100 })` as the minimum. The Sandbox property (Property 26) uses real child processes with scaled-down limits and runs in a separate `slow` test group in CI. Its sequences are limited to at most 6 calls and its per-call limit is 100 ms.
- **One test per property.** Each Correctness Property is implemented by a single property-based test, tagged with a comment in this format: `// Feature: reanimator, Property N: <property title>`.
- **Seeds for Reanimator's own tests.** Failing property tests print the fast-check seed and counterexample. Reanimator's test seeds are independent of the Pinned_Seed used in resurrection jobs.

### Test Doubles and Fixtures

| Double or fixture | Purpose |
|---|---|
| `FakeSandbox` | Records every `(target kind, function, inputs)` call and returns scripted `CallOutcome` lists. Used for Properties 5 to 9. |
| `FakeRegistryClient` | Returns scripted `RegistryResult` per package name. Used for Properties 24 and 25. |
| `FixturePackageSource` | Copies a local fixture package directory instead of calling npm. |
| `FakeCliDeps` | Records calls and captures stdout and stderr. Used for Properties 28 to 30. |
| `test/fixtures/cjs-pure` | A small CommonJS package with deterministic functions (add, pad, reverse). End-to-end `pass`. |
| `test/fixtures/cjs-flaky` | Exports a function that returns `Math.random()`. Flaky exclusion. With only this function exported, the end-to-end verdict is `inconclusive`. |
| `test/fixtures/cjs-hang` | Exports a function that loops forever for some inputs, and one that never resolves. |
| `test/fixtures/cjs-noisy` | Prints more than 1 MiB to stdout. |
| `test/fixtures/cjs-exit` | Calls `process.exit(7)` for some inputs. |
| `test/fixtures/dual` | Already a Dual_Package. |
| `test/fixtures/cjs-broken-patch` | A CommonJS package whose runtime export names are computed so the wrapper misses one. Patch failure. |

### Unit and Example Tests

Unit tests cover specific scenarios that properties do not:

- Default constants: threshold 730, runs 100, per-call 5 s, overall 30 s, cap 1 MiB, registry timeout 10 s (Requirements 2.3, 6.2, 7.2 to 7.4).
- `buildInstallArgs` always contains `--ignore-scripts` (7.5, 3.1).
- Analyzer reads the `types` and `typings` fields (3.2). Package-not-found and no-exports fixtures produce the right stopped reports (3.6, 3.7).
- A property file emitted by the Test_Generator contains only the repeatability assertion (4.5). A deliberately broken generated file stops the job with the file name and message (4.6).
- Child process id differs from the parent id (7.1). The CLI prints the Sandbox warning (7.8). The README contains the warning (7.8).
- End-to-end `resurrect` on `cjs-pure` writes `equivalence-report.json` and `.md` with verdict `pass`, and `--help` exits 0 (8.8, 9.15). A second end-to-end run on the same fixture with the same seed produces identical `properties` sections (6.13).
- End-to-end `resurrect` on a package whose only function is flaky produces verdict `inconclusive`, `functionsCompared` 0, a `warnings` entry, and CLI exit code 1. The Markdown output contains "Functions compared: 0 of 1" (8.11, 8.12, 9.16).
- Dashboard: page title contains "Reanimator", navigation links exist, the empty Graveyard message appears, download links exist, the unreachable-server banner appears when `fetch` fails, the Report_View shows the coverage line under the badge, and the reduced-motion media query wraps all animations (10.1, 10.2, 10.4, 10.6, 11.3, 12.6).
- CSS contrast: every text and background color pair defined in the stylesheet, including the amber `inconclusive` badge on the panel color, has a ratio of at least 4.5:1 (10.3).
- Server: `POST /api/jobs` starts one pipeline job, `GET /api/jobs/:id/events` delivers a step event less than 1 second after the pipeline emits it, and a second concurrent job gets 409 (11.4, 11.6, 11.8, 10.5).
- Dashboard usability (Requirement 14): the Resurrect_Form shows validation messages and sends no `fetch` for invalid input; a valid submit posts exactly the entered fields and sets the hash to `#/progress/<id>`; the tombstone buttons and the form share one in-flight guard; while a request is pending the file input, every "Resurrect" button, and the submit button are disabled and the indicator text is visible, and they are enabled again after a failure; the History_List renders its links and the empty message; loading `#/progress/<id>` and `#/report/<id>` with a fake `fetch` restores the views; an unknown job, a running job on the report address, and an errored job show their messages; a mismatch whose input is `<img src=x onerror=alert(1)>` renders as text and creates no `img` element; the "N more not shown" line appears past the cap; the Report_View has the "Back to Graveyard" and "Start a new resurrection" links; stopped reports show the Stop_Notice and the Disclaimer; the source of `app.ts` contains no `innerHTML`, `outerHTML`, or `insertAdjacentHTML` (14.1, 14.8, 14.13, 14.18 to 14.24, 14.26 to 14.28, 14.31, 14.36 to 14.38).
- Server (Requirement 14): `GET /api/jobs` returns an empty list on a new server, lists started jobs newest first with status and verdict, and `GET /api/jobs/:id` includes `startedAt`, `status`, and `verdict`. A second concurrent job still gets 409, and an unknown id returns 404 (14.15 to 14.17, 14.23, 14.29).
- Real pipeline reasons: the messages of `NpmPackageNotFoundError`, `PackageNotFoundError`, `NoTestableExportsError`, and `patchStopReason` are fed to `describeStop` so a wording change in the pipeline breaks a test (14.32 to 14.34).
- The CSS contrast test covers the new classes (loading indicator, notices, history list, details blocks) and the new animation sits inside the reduced-motion media query (10.3, 10.4).
- Visual design (Requirement 15): the token pair table passes at 4.5:1 and 3:1; the shipped stylesheet has no gradient, no `backdrop-filter`, no radius above 4px, no emoji, no animation outside the one reduced-motion block, and no `outline: none` without a replacement (15.3 to 15.6, 15.10, 15.11, 15.43, 15.48); the components set values through `textContent` only (15.13); the five Assembly_Line stations show the status as text and the Alive_Station follows the verdict (15.14, 15.15); each Instrument tree has a `<title>` and `<desc>` with the real values and distinct shapes for each state (15.19 to 15.24, 15.50); the Certificate shows the Disclaimer for every verdict and both hash texts (15.22 to 15.24); the Ledger totals equal the data totals (15.30); the empty, warming, and failed-experiment figures have no spinner element (15.44 to 15.46); a missing plate manifest leaves no `figure.plate` (15.39); a valid one renders the attribution (15.38, 15.40); static assets are served byte for byte with the right content types and a traversal attempt gets 404 (15.51, 15.52).
- Pipeline log events (Requirement 16): the real fixtures (`cjs-pure`, `cjs-flaky`, `dual`) and the fake-dependency stopped-path tests emit log events with the real values, removing the `log` events leaves the old event sequence (16.2, 16.4, 16.6); the CLI output is identical with and without log events (16.7); SSE delivers `event: log`, replays it with `Last-Event-ID`, and does not end the stream on it (16.8); past 500 log events the notice and `logsDropped` appear and step and `done` events still arrive (16.11, 16.12).
- A manual check in a real browser covers the full flow: scan, start by name, watch progress, reload on the progress and report addresses, a mismatch report, a package that is not found, an already-dual package, a second job while one runs, and a stopped server. It is a final-checkpoint step and is not automated.

### Required and Optional Property Tests

Not every property test carries the same value for the first working version. The tests are split by priority so that the core guarantees are always covered, and the rest can be deferred without blocking a release.

**Required** (these protect the equivalence verdict, the determinism of the evidence, the patch safety guarantees, and the Sandbox containment):

| Property | Reason |
|---|---|
| 1 | Codec round-trip underlies all comparison and report storage. |
| 3 | Seed determinism makes results repeatable. |
| 5 | Identical inputs across executions make the comparison valid. |
| 6 | Outcome comparison defines what "equivalent" means. |
| 7 | Flaky exclusion and coverage counts keep the verdict honest. |
| 10 | The verdict rule, including `inconclusive`, decides pass, fail, or inconclusive. |
| 12 | Report JSON round-trip protects the stored evidence. |
| 13 | The Disclaimer must always be present. |
| 17 | Export names must be preserved by the patch. |
| 18 | The patched package must be a Dual_Package. |
| 19 | The patch must add no dependencies. |
| 20 | The Original_Version must stay unchanged. |
| 26 | The Sandbox must stop runaway calls and keep the host running. |

**Optional** (written when time allows, and may be deferred): Properties 2, 4, 8, 9, 11, 14, 15, 16, 21, 22, 23, 24, 25, 27, 28, 29, 30, 31, and 32 to 59. Their behavior is still covered by unit and example tests where the Unit and Example Tests section lists them. Properties 32 to 59 (Dashboard view models, server job history, and the behavior of Requirements 14, 15, and 16) have the lowest priority among the optional tests, because the Dashboard is Stretch scope.

### Property Test Map

| Property | Priority | Unit under test | Generators |
|---|---|---|---|
| 1 | Required | `encode`, `decode` | Arbitrary values including special numbers and `"$t"` keys |
| 2 | Optional | `arbitraryFor` | Arbitrary `TypeDescriptor` trees |
| 3 | Required | `sampleInputs`, Prover input encoding | Function specs, seeds, run counts |
| 4 | Optional | `selectSeed`, pipeline with `FakeSandbox` | Optional seeds, stub random sources |
| 5 to 7 | Required | Prover with `FakeSandbox` | Specs, scripted outcome lists with injected differences and flaky functions |
| 8 to 9 | Optional | Prover with `FakeSandbox` | Scripted outcome lists with timeouts and injected faults |
| 10 | Required | `computeVerdict` | Arbitrary valid reports, including `stoppedAt`, `functionsCompared` of 0 and above |
| 11 | Optional | `buildStoppedReport` | Step names, reasons |
| 12 to 13 | Required | `toJson`, `fromJson`, `toMarkdown`, `reportView` | Arbitrary valid reports |
| 14 to 16 | Optional | `analyzeSource`, spec serializer, Test_Generator | Generated module sources, specs |
| 17 to 20 | Required | `generateEsmWrapper`, `diffExportNames`, `patchPackageJson`, `isDualPackage`, `hashTree` (temporary directories) | Name sets, package.json objects, file trees |
| 21 | Optional | `diffTrees` | File hash maps |
| 22 to 25 | Optional | `parseManifest`, `classify`, `Scanner` with `FakeRegistryClient` | Manifests, lockfiles by version, registry data, dates, thresholds |
| 26 | Required | Real `Sandbox` | Call plans with hanging, exiting, and normal calls |
| 27 | Optional | `CappedCollector` | Chunk lists, caps |
| 28 to 30 | Optional | `runCli` with `FakeCliDeps` | Valid and invalid argument lists, scan results, reports (pass, fail, inconclusive), thrown errors |
| 31 | Optional | `parsePackageSpec`, `formatPackageSpec` | npm names, versions, non-npm source strings |
| 32 to 33 | Optional (lowest priority) | `progressReducer`, `tombstonesFrom`, `reportView` | Event sequences, scan results, reports |
| 34 | Optional (lowest priority) | `validateResurrectForm`, `isNpmPackageSpec`, `parsePackageSpec`, `parseJobRequest` | Arbitrary strings, near-valid names and versions, non-npm source strings, integer and non-integer text |
| 35 to 36 | Optional (lowest priority) | `propertyDetails`, `formatWire`, `formatOutcome` | Property results with recorded details below, at, and above the cap; `Wire` values with every tag and long strings |
| 37 | Optional (lowest priority) | `createJobRunner` with a fake `resurrect` and an injected clock | Job start sequences with scripted outcomes |
| 38 to 39 | Optional (lowest priority) | `historyView`, `progressFromSnapshot`, `reportAvailability`, job runner snapshots | Job summaries, step and terminal event sequences |
| 40 to 41 | Optional (lowest priority) | `describeStop`, `describeApiError` | Step names, reasons, package specs, statuses, messages |
| 42 to 43 | Optional (lowest priority) | `requestReducer`, `controlsDisabled`, `busyMessage`, `reportView` | Action sequences, valid reports of every verdict including stopped |
| 44 | Optional (lowest priority) | Token pair table, `contrastRatio` | Rows of the pair table, arbitrary hex colors for the ratio laws |
| 45 to 46 | Optional (lowest priority) | `assemblyLine`, `aliveLamp`, `apparatusState`, `arcsOn` | Arbitrary `ProgressState` values (every status combination, verdict, and error) with and without a job |
| 47 | Optional (lowest priority) | `filterLogs`, `logLines` | Lists of log lines and event lists, arbitrary level and step sets |
| 48 to 49 | Optional (lowest priority) | `createJobRunner` with a fake `resurrect`, `progressReducer`, `progressLine` | Event sequences with log events inserted anywhere, more and fewer than the cap |
| 50 | Optional (lowest priority) | `log-messages.ts` builders | Names, versions, counts, reasons, and verdicts, including long and multi-line text |
| 51 to 53 | Optional (lowest priority) | `stripChart`, `anatomyFrom`, `ledgerTotals`, `shelfJars` | Property results, valid reports with excluded functions, job summaries of every status |
| 54 | Optional (lowest priority) | `reportTotals`, `JobRunner.list` | Valid reports and scripted job outcomes |
| 55 | Optional (lowest priority) | `gaugeAngle`, `gaugeMax`, `patchProgress` | Finite and non-finite numbers, step statuses |
| 56 | Optional (lowest priority) | `cssViolations` (test helper) and the shipped stylesheet | Stylesheets with declarations inside and outside the reduced-motion block |
| 57 | Optional (lowest priority) | `resolveAsset` | Arbitrary path text, traversal and escape strings, extensions |
| 58 | Optional (lowest priority) | `sha256Hex` with Node `webcrypto.subtle` | Arbitrary byte arrays |
| 59 | Optional (lowest priority) | `parsePlates` | Valid manifests and mutated or random text |

Properties 17 and 18 check the wrapper by parsing the generated source with the TypeScript parser and collecting its export names, and load the wrapper in the Sandbox in one separate example test to confirm the real module system exposes the same names.

### Build and Test Order

Required property tests are written together with the component they cover, in this order: wire codec (Property 1), Sandbox (26), Prover (3, 5, 6, 7), report generator (10, 12, 13), then Patcher (17 to 20). Optional property tests may be deferred and added after the required ones pass. Optional tests for the MVP components come first, followed by the Scanner properties (22 to 25) with the Simple phase and the CLI properties (28 to 31). Dashboard property tests (32, 33) and server tests arrive last, with the Stretch phase. The Requirement 14 property tests (34 to 43) and the job history server tests follow the Dashboard tests in the same phase. The Requirement 15 and 16 tests follow the three review phases of the task list: the token, stylesheet, asset, component, and Assembly_Line tests (44 to 46, 55 to 57) first, then the log and history tests (47 to 54, 58), and the plate test (59) last.
