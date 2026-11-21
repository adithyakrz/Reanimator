# Design Document

## Overview

Reanimator is a TypeScript tool that revives abandoned npm packages. It has two capabilities that share one codebase:

- **Scanner** (Simple priority): reads a `package.json` or `package-lock.json`, asks the npm registry about each dependency, and flags packages that are deprecated or stale.
- **Resurrection_Pipeline** (MVP priority): runs one chosen package through four steps. **Analyze** writes a Behavior_Spec. **Test** generates fast-check property tests and input generators. **Patch** applies one narrow modernization (CommonJS-only to dual CJS/ESM). **Prove** runs identical Pinned_Seed inputs through the Original_Version and both entry points of the Patched_Version and compares the outcomes.

Two front ends drive the same library code: the **CLI** (MVP) and a local web **Dashboard** (Stretch). Neither front end contains pipeline logic. Both call `runResurrection()` and `scan()`, so Requirement 13.4 and 13.5 hold by construction.

Random testing is evidence, not proof. The Disclaimer is part of the `EquivalenceReport` type, is written into every output format, and is checked by a property test.

**Requirements change needed.** This design adds a third verdict, `inconclusive`, which extends Requirement 8. The Verdict glossary entry in `requirements.md` currently says "pass" or "fail", and Requirement 8.2, 8.3, and 8.5 define the verdict only by Mismatch and Timeout_Case counts. `requirements.md` needs a matching update (glossary, a criterion for `inconclusive` when zero functions are compared, and the CLI exit code criteria in Requirement 9). This design document does not change `requirements.md`.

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
| No comparable functions | Verdict `inconclusive` when zero functions are compared (for example, every function was flaky), plus a `warnings` entry | A `pass` with nothing compared would be misleading. The report records `functionsTotal` and `functionsCompared` so coverage is visible. This extends Requirement 8, whose Verdict glossary entry says only "pass" or "fail", so `requirements.md` needs a matching update. |
| Non-npm package source | CLI exit code 2 (invalid option value) with a message saying only npm is supported | Requirement 13.3 requires a message. Exit code 2 follows Requirement 9.13. |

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
3. **Stretch**: local web server, SSE progress, Dashboard views, and the CLI `serve` command.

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
    H->>C: fork(runner.cjs), send {target, fn, inputs, startIndex}
    H->>H: start Overall_Timeout timer (30 s)
    loop each case i
        C-->>H: IPC {type: "start", i}
        H->>H: start Per_Call_Timeout timer (5 s)
        C->>C: call fn(...decode(inputs[i]))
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
  pipeline/    pipeline.ts, events.ts
  scanner/     manifest.ts, registry.ts, scanner.ts
  cli/         cli.ts, args.ts, exit-codes.ts
  server/      server.ts, jobs.ts, sse.ts          (Stretch)
  web/         index.html, styles.css, app.ts      (Stretch)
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
 *  {"$t":"unserializable","type":"function"}, {"$t":"oversize","bytes":N}. */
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
  runCalls(target: ModuleTarget, fnName: string, inputs: Wire[][], limits?: Partial<SandboxLimits>): Promise<SandboxRunResult>;
  /** Lists own enumerable export names and which are functions. Used by Analyzer and Patcher. */
  listExports(target: ModuleTarget, limits?: Partial<SandboxLimits>): Promise<ExportListing>;
  /** Runs `npm` with fixed arguments. Always includes --ignore-scripts for install commands. */
  runNpm(args: string[], cwd: string, limits?: Partial<SandboxLimits>): Promise<NpmResult>;
}

export interface ExportListing { names: string[]; functionNames: string[]; hasDefault: boolean; defaultIsFunction: boolean }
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
- **Crash handling.** If the child exits during case `i` (for example, package code calls `process.exit`), the host records `crash` for case `i` and respawns. Two versions that both crash on a case compare as equal. Requirement 7.6 holds because the host process never throws on child failure.
- **Load error.** If the module fails to load, the child sends `load-error` and every case gets that outcome without respawns.
- **Output cap.** Child stdout and stderr go through `CappedCollector`. Extra bytes are discarded and `outputTruncated` is set. Return values travel over IPC and are separately limited to 64 KiB each by the codec (`oversize` marker).
- **Install scripts.** `runNpm` is only called by `PackageSource`, which builds arguments with `buildInstallArgs`. The `--ignore-scripts` flag is always present.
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
4. Update only the `exports` field (and `module` as a convenience) of the patched `package.json`. The generated map is `{ ".": { "import": "./esm/index.mjs", "require": "./<main>" }, "./package.json": "./package.json", "./*": "./*" }`. The `"./*"` pattern preserves existing deep imports. No dependency field is touched.
5. Load the ESM entry through `Sandbox.listExports`. `diffExportNames(original, esm)` returns the missing names; any missing name stops the job (Requirement 5.7).
6. Compute `diffTrees(hashTree(original) , hashTree(patched))` and write `patch-summary.json`.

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

1. `inputs = sampleInputs(f, seed, runs)` encoded with `encode`.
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

The verdict is always derived, never set independently. `toMarkdown` shows the line "Functions compared: N of M" near the verdict. For stopped reports, `functionsCompared` is 0, and `functionsTotal` is the function count from the BehaviorSpec if the Analyze step produced one, else 0.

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
| `GET /api/jobs/:id` | Current `JobSnapshot` (step statuses, report when finished) |
| `GET /api/jobs/:id/events` | SSE stream of `JobEvent` |
| `GET /api/jobs/:id/report.json`, `report.md` | Report downloads with `Content-Disposition: attachment` |

```ts
export interface JobSnapshot { jobId: string; package: string; steps: Record<StepName, { status: StepStatus; reason?: string }>; report?: EquivalenceReport }
```

SSE details: each event has an increasing `id`, and the server keeps the full event list per job so a reconnecting `EventSource` (which sends `Last-Event-ID`) receives the events it missed. The server sends `: keep-alive` comments every 15 seconds. Events are written to the response as soon as `onEvent` is called, with no batching, which meets the 1-second update target in Requirement 11.6.

### Dashboard (Stretch)

Views are selected by URL hash: `#/graveyard`, `#/progress/:jobId`, `#/report/:jobId`. A fixed navigation bar links to all three (Requirement 10.2).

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

- **Theme.** CSS custom properties on `:root`: background `#0b0710`, panel `#17101f`, text `#e8e1f0`, accent orange `#ff8c1a`, pass green `#4ade80`, fail red `#ff6b6b`, inconclusive amber `#fbbf24`, muted text `#b9a9cc`. Every text and background pair used has a contrast ratio of at least 4.5:1 (for example `#e8e1f0` on `#0b0710` is above 14:1, `#ff6b6b` on `#17101f` is above 6:1, and `#fbbf24` on `#17101f` is above 10:1). A unit test computes the ratios from the CSS variables, including the amber pair.
- **Graveyard.** A grid of tombstones (rounded-top cards with a cross glyph). Each shows name, version, last publish date, and reason chips. A flagged tombstone has a "Resurrect" button. An empty list shows "No dead packages were found."
- **Progress_View.** Four horizontal steps (Analyze, Test, Patch, Prove). Statuses are text plus icon (pending: hollow candle; running: flickering candle; succeeded: lit candle; failed: cracked skull) with the failure reason shown under a failed step. A browser `EventSource` drives the view through `progressReducer`. On the `done` event the app navigates to the Report_View.
- **Report_View.** A large verdict badge with the text `PASS` (green), `FAIL` (red), or `INCONCLUSIVE` (amber), so color is not the only signal. The coverage line "Functions compared: N of M" appears directly under the badge. Below it: a table of properties with per-entry-point results, a list of excluded Non_Deterministic_Functions with reasons, the seed, the Disclaimer, and links to the JSON and Markdown downloads.
- **Motion.** Candle flicker and fog drift are CSS animations wrapped in `@media (prefers-reduced-motion: no-preference)`. With reduced motion, the page renders statically.
- **Unreachable server.** `EventSource` `error` events and failed `fetch` calls show a banner: "The Reanimator server is unreachable." A periodic `GET /api/health` clears the banner when the server returns.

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

### Job output directory

```
<out>/<name>-<version>/
  original/                  npm install tree of the Original_Version (never modified)
  patched/                   Working_Copy with the Patched_Version
  behavior-spec.json
  tests/generators.ts
  tests/<function>.property.ts
  patch-summary.json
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

**Validates: Requirements 6.9, 6.10, 8.6**

### Property 8: Case accounting and timeouts do not stop the run

*For any* run count `N` (the default 100 when none is supplied) and any placement of timeouts among the outcomes, every non-excluded property reports `casesRun = N` for each entry point, and each case is counted exactly once as a match, a Mismatch, or a Timeout_Case, so `matches + mismatches + timeouts = N` per entry point. A timeout at case `i` never prevents cases after `i` from being evaluated.

**Validates: Requirements 6.3, 6.6, 6.11, 8.1**

### Property 9: Faults are attributed to the correct entry point and recorded

*For any* injected fault set (mismatching outcomes at chosen case indices in the `cjs`, `esm`, or both entry points), the report's `EntryPointResult` for each entry point counts exactly the faults injected into it, and the other entry point's counts stay unchanged. Each mismatch has a `MismatchRecord` (up to the recording limit of 20) with the function name, the case index, the entry point, the input, the original result, and the patched result. Counts remain exact even when records are capped.

**Validates: Requirements 6.12, 8.4**

### Property 10: Verdict is pass only with compared functions and no failures

*For any* report content, `computeVerdict` returns `'fail'` if and only if `stoppedAt` is non-null or any property has a mismatch or timeout in the `cjs` or `esm` entry point. It returns `'inconclusive'` if and only if the result is not `'fail'` and `functionsCompared` is 0. It returns `'pass'` otherwise. Therefore `'pass'` implies `functionsCompared` is at least 1, with zero mismatches and zero timeouts. For non-stopped reports, `functionsCompared` equals `functionsTotal - excludedFunctions.length` and equals `properties.length`.

**Validates: Requirements 8.2, 8.3, 8.5, 8.6**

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

**Validates: Requirements 9.9, 9.10, 9.11, 9.12, 9.13, 9.14**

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

**Validates: Requirements 11.1, 11.2, 12.1, 12.2, 12.3, 12.4**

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

Stopped jobs always reach the report generator, so a stopped job produces both a JSON and a Markdown report with verdict `fail`, the stopped step, the reason, and the Disclaimer.

## Testing Strategy

### Applicability of Property-Based Testing

PBT applies to the core of Reanimator: the codec, input generation, comparison, verdict, report serialization, scanner classification, manifest parsing, patch generation, argument handling, and the dashboard view models. These are pure or near-pure functions with large input spaces. PBT does not apply to the following areas, which use example-based and integration tests instead:

- The real npm registry and real `npm install` (external services). Tests inject `RegistryClient` and `PackageSource` fakes, and one optional network test runs when `REANIMATOR_NETWORK_TESTS=1`.
- HTML and CSS rendering, theme colors, reduced motion, and the navigation layout. These use DOM example tests and a CSS contrast check.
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
- End-to-end `resurrect` on a package whose only function is flaky produces verdict `inconclusive`, `functionsCompared` 0, a `warnings` entry, and CLI exit code 1. The Markdown output contains "Functions compared: 0 of 1".
- Dashboard: page title contains "Reanimator", navigation links exist, the empty Graveyard message appears, download links exist, the unreachable-server banner appears when `fetch` fails, the Report_View shows the coverage line under the badge, and the reduced-motion media query wraps all animations (10.1, 10.2, 10.4, 10.6, 11.3, 12.6).
- CSS contrast: every text and background color pair defined in the stylesheet, including the amber `inconclusive` badge on the panel color, has a ratio of at least 4.5:1 (10.3).
- Server: `POST /api/jobs` starts one pipeline job, `GET /api/jobs/:id/events` delivers a step event less than 1 second after the pipeline emits it, and a second concurrent job gets 409 (11.4, 11.6, 11.8, 10.5).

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

**Optional** (written when time allows, and may be deferred): Properties 2, 4, 8, 9, 11, 14, 15, 16, 21, 22, 23, 24, 25, 27, 28, 29, 30, 31, 32, and 33. Their behavior is still covered by unit and example tests where the Unit and Example Tests section lists them. Properties 32 and 33 (Dashboard view models) have the lowest priority among the optional tests, because the Dashboard is Stretch scope.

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

Properties 17 and 18 check the wrapper by parsing the generated source with the TypeScript parser and collecting its export names, and load the wrapper in the Sandbox in one separate example test to confirm the real module system exposes the same names.

### Build and Test Order

Required property tests are written together with the component they cover, in this order: wire codec (Property 1), Sandbox (26), Prover (3, 5, 6, 7), report generator (10, 12, 13), then Patcher (17 to 20). Optional property tests may be deferred and added after the required ones pass. Optional tests for the MVP components come first, followed by the Scanner properties (22 to 25) with the Simple phase and the CLI properties (28 to 31). Dashboard property tests (32, 33) and server tests arrive last, with the Stretch phase.
