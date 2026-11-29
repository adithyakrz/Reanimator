# Implementation Plan: Reanimator

## Overview

Reanimator is built in TypeScript in three phases that follow the requirement priorities and the design's Build Order.

1. **MVP** (Requirements 3 to 9 and 13): project setup, wire codec, Sandbox, PackageSource, Analyzer, Test_Generator, Patcher, Prover, report generator, Resurrection_Pipeline, and the CLI `resurrect` command with `--help`, usage, exit codes, and the Sandbox warning.
2. **Simple** (Requirements 1 and 2): Scanner (manifest parsing, registry client, classification) and the CLI `scan` command.
3. **Stretch** (Requirements 10 to 12 and 14 to 16): local web server with SSE, Dashboard (Graveyard, Progress_View, Report_View), the CLI `serve` command, and, in Phase 4, the Dashboard usability work (resurrect form, mismatch details, job history, clearer states and errors), the laboratory visual design (design tokens, self-hosted fonts, component library, Assembly_Line, SVG instruments, Ledger and Specimen_Shelf, Log_View, motion, accessibility), and the pipeline log events. Phase 4 has three review phases. Each ends with a screenshot checkpoint and a stop for the user's review.

Code under `src/server` and `src/web` is never imported by MVP or Simple modules. Required property tests (1, 3, 5, 6, 7, 10, 12, 13, 17, 18, 19, 20, 26) are not marked optional. All other property tests are marked optional with `*`. Every property test carries the comment `// Feature: reanimator, Property N: <title>` and uses `fc.assert(fc.property(...), { numRuns: 100 })` as the minimum.

## Tasks

### Phase 1: MVP

- [x] 1. Set up the project
  - Create `package.json` (ESM-agnostic Node 20+ TypeScript project), `tsconfig.json`, and a Vitest config with a default group and a `slow` group for real child-process tests
  - Set `"engines": { "node": ">=20" }` in `package.json`
  - Add dependencies: `typescript`, `fast-check`, `vitest`, `semver`, `@types/node`, `@types/semver`
  - Create the module layout from the design: `src/{wire,sandbox,package,analyzer,testgen,patcher,prover,report,pipeline,scanner,cli,server,web}` and `test/{fixtures}`
  - Add npm scripts for build, `test` (`vitest --run`), and `test:slow`
  - _Requirements: 13.1, 13.2_

- [x] 2. Implement the wire codec
  - [x] 2.1 Implement `encode` and `decode` in `src/wire/codec.ts`
    - Define the `Wire` type and the tagged forms for `undefined`, `NaN`, `Infinity`, `-Infinity`, `-0`, `bigint`, `$t` key escaping, `unserializable`, and `oversize` (64 KiB limit)
    - _Requirements: 6.7, 6.8, 6.12_

  - [x] 2.2 Write property test for the wire codec
    - **Property 1: Wire codec round-trip**
    - **Validates: Requirements 6.7, 6.8, 6.12**

- [x] 3. Implement the Sandbox
  - [x] 3.1 Implement `CappedCollector` in `src/sandbox/capped-collector.ts`
    - Retain at most `cap` bytes, discard the rest, expose `bytes` and `truncated`
    - _Requirements: 7.4_

  - [x] 3.2 Write property test for the output cap
    - **Property 27: Output cap**
    - **Validates: Requirements 7.4**

  - [x] 3.3 Implement `Sandbox` in `src/sandbox/sandbox.ts` and `src/sandbox/runner.cjs`
    - Define `SandboxLimits`, `DEFAULT_LIMITS` (30 s, 5 s, 1 MiB), `ModuleTarget`, `CallOutcome`, `SandboxRunResult`, `ExportListing`, `NpmResult`
    - Implement `runCalls` with `child_process.fork`, IPC `start`/`done` messages, per-call watchdog with `SIGKILL` and respawn at `startIndex = i + 1`, crash outcomes, `load-error` outcomes, and the overall timeout that records remaining cases as `timeout/overall`
    - Support `cjs` (`require`) and `esm` (`import(pathToFileURL(...))`) targets, awaiting returned promises
    - Pipe child stdout and stderr through `CappedCollector`
    - Implement `listExports` and `runNpm`, and `buildInstallArgs` (always includes `--ignore-scripts`)
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7_

  - [x] 3.4 Write property test for Sandbox termination of runaway calls
    - **Property 26: Sandbox terminates runaway calls and the host continues**
    - Use real child processes, scaled-down limits (100 ms per call), at most 6 calls, in the `slow` group
    - **Validates: Requirements 7.2, 7.3, 7.6**

  - [x] 3.5 Write unit tests for the Sandbox
    - Default constants (30 s, 5 s, 1 MiB), `buildInstallArgs` contains `--ignore-scripts`, child pid differs from the host pid, no Sandbox filesystem-isolation claim in exported docs
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.7_

- [x] 4. Implement PackageSource
  - [x] 4.1 Implement `PackageSource` in `src/package/package-source.ts`
    - `parsePackageSpec`, `formatPackageSpec`, `UnsupportedSourceError` (message states only npm is supported), `NpmPackageNotFoundError`, and `acquire` using `Sandbox.runNpm` with `buildInstallArgs`
    - Add a `FixturePackageSource` in `test/` that copies a local fixture directory instead of calling npm
    - _Requirements: 3.1, 3.6, 7.5, 13.2, 13.3_

  - [x] 4.2 Write property test for package source parsing
    - **Property 31: Only npm package sources are accepted**
    - **Validates: Requirements 13.3**

  - [x] 4.3 Write unit tests for PackageSource
    - Install arguments always include `--ignore-scripts`, `E404` maps to `NpmPackageNotFoundError`
    - _Requirements: 3.1, 3.6, 7.5_

- [x] 5. Implement the Analyzer
  - [x] 5.1 Define BehaviorSpec data models and serializer in `src/analyzer/behavior-spec.ts`
    - `TypeDescriptor`, `TypedSlot`, `ExportedFunctionSpec`, `BehaviorSpec`, plus write and parse helpers for `behavior-spec.json`
    - _Requirements: 3.3, 3.8_

  - [x] 5.2 Implement `analyzeSource` and `Analyzer.analyze` in `src/analyzer/analyzer.ts`
    - Use the TypeScript compiler API on `types`/`typings` files and sources reachable from `main`, plus `Sandbox.listExports` for runtime exports
    - Map declared types to `TypeDescriptor`, infer from defaults and JSDoc with `provenance: 'inferred'`, otherwise `unknown`
    - Throw `PackageNotFoundError` and `NoTestableExportsError`, and write `behavior-spec.json` to the job output directory
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8_

  - [x] 5.3 Write property test for behavior spec completeness
    - **Property 14: Behavior spec completeness**
    - **Validates: Requirements 3.3, 3.4, 3.5**

  - [x] 5.4 Write property test for behavior spec round-trip
    - **Property 15: Behavior spec round-trip**
    - **Validates: Requirements 3.8**

  - [x] 5.5 Write unit tests for the Analyzer
    - Reads the `types` and `typings` fields, package-not-found and no-exports fixtures produce the right errors
    - _Requirements: 3.2, 3.6, 3.7_

- [x] 6. Implement the Test_Generator
  - [x] 6.1 Implement `arbitraryFor`, `typeKey`, and `sampleInputs` in `src/testgen/arbitraries.ts`
    - `unknown` maps to `fc.jsonValue()`, sampling uses `fc.sample(arbitrary, { seed, numRuns })`
    - _Requirements: 4.2, 4.3, 6.1, 6.13_

  - [x] 6.2 Write property test for generated input types
    - **Property 2: Generated inputs conform to the declared type**
    - **Validates: Requirements 4.2, 4.3**

  - [x] 6.3 Write property test for seed determinism of input sampling
    - **Property 3: Seed determinism**
    - Cover `sampleInputs` here. The Prover input-encoding half is added in task 8.6
    - **Validates: Requirements 6.1, 6.13**

  - [x] 6.4 Implement `TestGenerator.generate` and `checkCompiles` in `src/testgen/test-generator.ts` and `src/testgen/compile-check.ts`
    - Emit `tests/generators.ts` (one export per distinct `typeKey`) and `tests/<function>.property.ts` per function containing only the repeatability assertion and the supplied seed
    - Run `ts.createProgram` diagnostics and report file name and message on failure
    - _Requirements: 4.1, 4.2, 4.4, 4.5, 4.6, 4.7_

  - [x] 6.5 Write property test for test artifact completeness
    - **Property 16: Test artifact completeness**
    - **Validates: Requirements 4.1, 4.2, 4.4, 4.7**

  - [x] 6.6 Write unit tests for the Test_Generator
    - A property file contains only the repeatability assertion, a deliberately broken generated file reports the file name and compiler message
    - _Requirements: 4.5, 4.6_

- [x] 7. Implement the Patcher
  - [x] 7.1 Implement the pure patch functions in `src/patcher/patcher.ts` and `src/patcher/esm-wrapper.ts`
    - `isDualPackage`, `patchPackageJson` (adds `exports` with `import` and `require`, `./package.json`, and `./*`, changes no dependency field), `generateEsmWrapper`, `diffExportNames`
    - _Requirements: 5.2, 5.3, 5.4, 5.6, 5.7_

  - [x] 7.2 Write property test for export name preservation
    - **Property 17: Public export names are preserved**
    - **Validates: Requirements 5.3, 5.7**

  - [x] 7.3 Write property test for the Dual_Package result
    - **Property 18: Patched package.json is a Dual_Package, and patching is idempotent in effect**
    - **Validates: Requirements 5.2, 5.6**

  - [x] 7.4 Write property test for no new dependencies
    - **Property 19: No new dependencies**
    - **Validates: Requirements 5.4**

  - [x] 7.5 Implement `hashTree` and `diffTrees` in `src/patcher/tree-diff.ts`
    - `FileHashMap` (sha256 per relative path) and `PatchSummary` with `added`, `modified`, `removed`
    - _Requirements: 5.5, 5.8_

  - [x] 7.6 Write property test for patch summary accuracy
    - **Property 21: Patch summary matches the actual change**
    - **Validates: Requirements 5.5**

  - [x] 7.7 Implement `Patcher.patch`
    - Copy `installRoot` to `<jobDir>/patched`, return `no-patch` for dual packages, `unsupported-format` for ESM-only packages, write `esm/index.mjs`, update `package.json`, load the ESM entry through `Sandbox.listExports`, fail with missing names when `diffExportNames` is non-empty, and write `patch-summary.json`
    - Record `hashTree(original)` before and after, and abort with an internal error if it changed
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8_

  - [x] 7.8 Write property test that the Original_Version is unchanged
    - **Property 20: Original is unchanged**
    - Use temporary directories, cover both successful and failed patches
    - **Validates: Requirements 5.1, 5.8**

  - [x] 7.9 Write unit tests for the Patcher
    - Already-dual report reason, ESM-only `unsupported-format`, patch summary file is written
    - _Requirements: 5.5, 5.6, 5.7_

- [x] 8. Implement the Prover
  - [x] 8.1 Define report data models in `src/report/report.ts`
    - `EquivalenceReport`, `PropertyResult`, `EntryPointResult`, `MismatchRecord`, `TimeoutRecord`, `FlakyExclusion`, `Verdict`, and the `DISCLAIMER` constant
    - _Requirements: 8.1, 8.4, 8.6, 8.7, 8.11_

  - [x] 8.2 Create the `FakeSandbox` test double in `test/doubles/fake-sandbox.ts`
    - Record every `(target kind, function, inputs)` call and return scripted `CallOutcome` lists
    - _Requirements: 6.4, 6.5, 6.9_

  - [x] 8.3 Implement `compareOutcomes` and `selectSeed` in `src/prover/compare.ts`
    - Follow the comparison table in the design (`isDeepStrictEqual` on decoded values, error name and message, crash vs crash, load-error vs load-error)
    - _Requirements: 6.6, 6.7, 6.8, 6.14_

  - [x] 8.4 Write property test for outcome comparison
    - **Property 6: Outcome comparison semantics**
    - **Validates: Requirements 6.6, 6.7, 6.8**

  - [x] 8.5 Implement `Prover.prove` in `src/prover/prover.ts`
    - Sample inputs once per function, run the Original_Version twice (A then B) before any patched run, exclude flaky functions with a reason naming the first differing case, run patched CJS (`require`) and patched ESM (`import`) with the same inputs, count each case once as match, Mismatch, or Timeout_Case, cap detail records at 20, and emit progress
    - Default 100 runs, user-supplied runs, and `functionsCompared` equal to `functionsTotal` minus exclusions
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 6.8, 6.9, 6.10, 6.11, 6.12, 6.13, 6.14_

  - [x] 8.6 Extend the Property 3 test to Prover input encoding
    - **Property 3: Seed determinism**
    - Assert the encoded inputs sent to `FakeSandbox` in two independent proves with the same seed, version, and run count are identical
    - **Validates: Requirements 6.1, 6.13**

  - [x] 8.7 Write property test for identical inputs across executions
    - **Property 5: Identical inputs across all executions**
    - **Validates: Requirements 6.4, 6.5, 6.9**

  - [x] 8.8 Write property test for flaky function exclusion
    - **Property 7: Flaky functions are excluded and recorded**
    - **Validates: Requirements 6.9, 6.10, 8.6, 8.11**

  - [x] 8.9 Write property test for case accounting
    - **Property 8: Case accounting and timeouts do not stop the run**
    - **Validates: Requirements 6.3, 6.6, 6.11, 8.1**

  - [x] 8.10 Write property test for fault attribution
    - **Property 9: Faults are attributed to the correct entry point and recorded**
    - **Validates: Requirements 6.12, 8.4**

- [x] 9. Implement the report generator
  - [x] 9.1 Implement `computeVerdict`, `buildReport`, and `buildStoppedReport` in `src/report/verdict.ts` and `src/report/report.ts`
    - Verdict rules in order: `fail`, then `inconclusive` when `functionsCompared === 0`, then `pass`
    - Stopped reports have verdict `fail`, `functionsCompared` 0, the step and reason, and the Disclaimer
    - Add the warning "No comparable functions: every function was excluded." and `excludedNote` when applicable
    - _Requirements: 8.1, 8.2, 8.3, 8.5, 8.6, 8.10, 8.11, 8.12_

  - [x] 9.2 Write property test for the verdict rule
    - **Property 10: Verdict is pass only with compared functions and no failures**
    - **Validates: Requirements 8.2, 8.3, 8.5, 8.6, 8.12**

  - [x] 9.3 Write property test for stopped reports
    - **Property 11: Stopped jobs produce a fail report**
    - **Validates: Requirements 8.10**

  - [x] 9.4 Implement `toJson`, `fromJson`, and `toMarkdown` in `src/report/report.ts` and `src/report/markdown.ts`
    - Markdown shows "Functions compared: N of M" near the verdict, lists excluded functions with the exclusion note, and always ends with the Disclaimer
    - _Requirements: 8.4, 8.6, 8.7, 8.8, 8.11_

  - [x] 9.5 Write property test for the report JSON round-trip
    - **Property 12: Equivalence report JSON round-trip**
    - **Validates: Requirements 8.9**

  - [x] 9.6 Write property test for the Disclaimer
    - **Property 13: Disclaimer is always present**
    - Cover `report.disclaimer`, `toJson`, and `toMarkdown`. The `reportView` assertion is added in task 19.2
    - **Validates: Requirements 8.7, 8.10**

  - [x] 9.7 Write unit tests for the report generator
    - Markdown contains "Functions compared: 0 of 1" for an inconclusive report, the example report from the design parses with `fromJson`
    - _Requirements: 8.8, 8.11, 8.12_

- [x] 10. Implement the Resurrection_Pipeline and end-to-end fixtures
  - [x] 10.1 Implement `runResurrection` in `src/pipeline/pipeline.ts` and `src/pipeline/events.ts`
    - Define `StepName`, `StepStatus`, `JobEvent`, `ResurrectOptions`, `ResurrectResult`, `PipelineDeps`
    - Sequence Analyze, Test, Patch, Prove, emit `running` then `succeeded`/`failed` per step, convert every stop path into `buildStoppedReport`, write `equivalence-report.json` and `.md` plus the job directory layout, emit the final `done` event (`inconclusive` when nothing was compared), and rethrow unexpected errors after a best-effort `error` event
    - _Requirements: 3.6, 3.7, 4.6, 5.6, 5.7, 8.8, 8.10, 13.5_

  - [x] 10.2 Write property test for seed selection and recording
    - **Property 4: Seed selection and recording**
    - **Validates: Requirements 6.14, 8.1**

  - [x] 10.3 Write unit tests for stopped pipeline paths
    - Package not found, no exports, compile error, already-dual, and missing-export stops each write JSON and Markdown reports with verdict `fail` and the Disclaimer
    - _Requirements: 3.6, 3.7, 4.6, 5.6, 5.7, 8.10_

  - [x] 10.4 Create the end-to-end fixture packages under `test/fixtures/`
    - `cjs-pure` (add, pad, reverse), `cjs-flaky` (only `Math.random()`), `cjs-hang` (infinite loop for some inputs, a never-resolving promise), `cjs-exit` (`process.exit(7)` for some inputs), `cjs-noisy` (over 1 MiB to stdout), `dual` (already dual), `cjs-broken-patch` (computed runtime export names that the wrapper misses)
    - _Requirements: 5.6, 5.7, 6.9, 6.11, 7.3, 7.4, 7.6_

  - [x] 10.5 Write end-to-end test for `cjs-pure`
    - Verdict `pass`, JSON and Markdown reports written, and a second run with the same seed produces identical `properties` sections
    - _Requirements: 6.13, 8.2, 8.8_

  - [x] 10.6 Write end-to-end test for `cjs-flaky`
    - Function is excluded, verdict `inconclusive`, `functionsCompared` 0, a `warnings` entry, Markdown contains "Functions compared: 0 of 1"
    - _Requirements: 6.10, 8.6, 8.11, 8.12_

  - [x] 10.7 Write end-to-end test for `cjs-hang`
    - Hanging and never-resolving calls become Timeout_Cases, the run continues, verdict `fail`
    - _Requirements: 6.11, 7.3, 8.3_

  - [x] 10.8 Write end-to-end test for `cjs-exit`
    - Calls that exit with code 7 are recorded as crash outcomes, the host keeps running
    - _Requirements: 7.6_

  - [x] 10.9 Write end-to-end test for `cjs-noisy`
    - Captured output is capped at 1 MiB, `outputTruncated` is set, and the job completes
    - _Requirements: 7.4_

  - [x] 10.10 Write end-to-end test for `dual`
    - Stopped report at step `patch` with the already-dual reason, verdict `fail`
    - _Requirements: 5.6, 8.10_

  - [x] 10.11 Write end-to-end test for `cjs-broken-patch`
    - Stopped report at step `patch` listing the missing export name
    - _Requirements: 5.7, 8.10_

- [x] 11. Implement the CLI resurrect command
  - [x] 11.1 Implement argument parsing in `src/cli/args.ts` and `src/cli/exit-codes.ts`
    - `node:util` `parseArgs` in strict mode, validate positive integers for `--runs` and `--threshold`, integer for `--seed`, non-npm package sources map to a usage error, usage text for each command and `--help`
    - `exitCodeForScan` and `exitCodeForVerdict` (`pass` 0, `fail` and `inconclusive` 1)
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.13, 9.15, 9.16, 13.3_

  - [x] 11.2 Implement `runCli` in `src/cli/cli.ts` with the `resurrect` handler
    - Pass `--seed`, `--runs`, and `--out` to `runResurrection`, print the Sandbox warning and progress lines to stderr, print a human summary or exactly one JSON document with `--json`, return exit codes 0, 1, 2, and 3, and leave the `scan` handler as a stub until task 15.1
    - _Requirements: 9.2, 9.4, 9.5, 9.6, 9.7, 9.8, 9.11, 9.12, 9.13, 9.14, 9.15, 9.16, 13.4, 13.5_

  - [x] 11.3 Add the executable entry point and the README warning
    - Add `bin` to `package.json` with a `src/cli/main.ts` that wires real dependencies, and add the "Sandbox is not a security boundary" warning to `README.md`
    - _Requirements: 7.8_

  - [x] 11.4 Write unit and end-to-end tests for the CLI resurrect path
    - `--help` exits 0, the CLI prints the Sandbox warning, README contains the warning, `resurrect` on `cjs-pure` writes the reports and exits 0, `resurrect` on `cjs-flaky` exits 1, unknown option exits 2
    - _Requirements: 7.8, 8.8, 9.8, 9.11, 9.13, 9.15, 9.16_

  - [x] 11.5 Write an architecture test for shared implementation
    - `cli` and `server` import `runResurrection` and `scan` from the same modules and import no step module directly
    - _Requirements: 13.4, 13.5_

- [x] 12. Run resurrect on three real abandoned npm packages that fit the tool, record outcomes in docs/benchmark.md
  - Pick three real npm packages that are deprecated or no new version published in over 730 days, CommonJS-only (not already dual), and export mostly pure functions
  - Run `reanimator resurrect <name>@<version> --seed <fixed seed> --json` for each package inside a disposable container or VM (the Sandbox is not a security boundary)
  - Record in `docs/benchmark.md` for each package: name, version, why it was chosen, seed, runs, verdict (pass, fail, or inconclusive), functions compared N of M, mismatches, timeouts, excluded flaky functions, and any stopped step with its reason
  - Add a note in `docs/benchmark.md` that random testing is evidence, not formal proof
  - _Requirements: 3.1, 5.2, 6.1, 6.5, 6.10, 7.8, 8.7, 8.11, 9.2, 9.4, 9.7_
- [x] 13. Checkpoint - MVP complete
  - Ensure all tests pass, ask the user if questions arise.

- [x] 13.1 Mutation check: prove the Prover catches a deliberately broken patch, record outcome in docs/mutation-check.md
  - For each of the three benchmark packages (left-pad@1.3.0, dashify@2.0.0, ordinal@1.0.3), take the patched copy and introduce one small deliberate behavior change (for example change a return value or drop a branch), keeping the change minimal and described in the doc
  - Run the Prover on the original versus the mutated patched copy with the same fixed seed (12345) and runs (100), inside a disposable container (the Sandbox is not a security boundary). Do not require() package code in the main process
  - Expect verdict `fail` with at least one mismatch for each mutation. If a mutation is not detected, record it as a finding and do not hide it
  - Record in `docs/mutation-check.md` for each package: the mutation applied, seed, runs, verdict, mismatches found, and a first example mismatch (input, original output, mutated output)
  - Add a note in `docs/mutation-check.md` that random testing is evidence, not formal proof, and that a detected mutation shows the Prover can catch that kind of change, not that every change would be caught
  - Do not commit the mutated copies and do not change the product code to make a mutation detectable
  - _Requirements: 6.1, 8.7, 8.8, 9.2_

- [x] 13.2 Bias generators toward useful inputs, then rerun 13.1
  - In `docs/benchmark.md`, replace the claim that left-pad is the strongest result with a short note that the 13.1 mutation check missed a padding-side mutation, so the left-pad pass says little about its padding code, linking to `docs/mutation-check.md`. Change nothing else there at this step
  - Change only generator code in `src/testgen` and its tests: `number` becomes `fc.oneof` of small integers (about -5..50), boundary values (0, -1, 1, NaN, Infinity) and the existing full-range `fc.double()`; `string` adds short strings with mixed case, spaces, punctuation and digits alongside the existing generator; `unknown` becomes `fc.oneof` of the new number and string generators and `fc.jsonValue()`. Keep seeds deterministic. Add a fixed-seed test showing the number generator yields some integers in 0..50
  - Do not touch the Prover verdict logic, the Sandbox, the CLI or other product code
  - Commit the mutation driver as `scripts/mutation-check.mjs` (args: original dir, mutated dir; seed 12345, 100 runs) with a short note on the Docker command used
  - Rerun in Docker (same setup as the benchmark) with seed 12345 and 100 runs: the same three mutations, and the three unmodified benchmark packages, which must still pass
  - In `docs/mutation-check.md` keep the original table and add a table "After generator fix (task 13.2)"; state plainly whether left-pad is now detected and why not if it is still missed. If benchmark numbers changed, update the benchmark table and note that the generators changed
  - Run `npm test` and fix failures
  - _Requirements: 4.5, 4.6, 6.1, 8.7, 8.8_

### Phase 2: Simple

- [x] 14. Implement the Scanner
  - [x] 14.1 Implement manifest parsing in `src/scanner/manifest.ts`
    - `parseManifest` for `package.json` (three dependency fields) and `package-lock.json` (lockfileVersion 1, 2, 3), de-duplicate by `name@version`, `ManifestError` (`missing`, `invalid-json`, `unsupported-name`), accept only the base names `package.json` and `package-lock.json`
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 2.8_

  - [x] 14.2 Write property test for manifest extraction
    - **Property 22: Manifest extraction and de-duplication**
    - **Validates: Requirements 1.1, 1.2, 1.3, 1.6, 2.8**

  - [x] 14.3 Write property test for manifest rejection
    - **Property 23: Invalid manifests are rejected with the path**
    - **Validates: Requirements 1.4, 1.5, 1.7**

  - [x] 14.4 Implement `classify` in `src/scanner/scanner.ts`
    - Constants `DEFAULT_STALENESS_DAYS` (730) and `REGISTRY_TIMEOUT_MS` (10 000), `deprecated` and `stale` reasons (stale only when strictly more than the threshold), `lastPublish` from per-version `time` entries
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.7, 2.9_

  - [x] 14.5 Write property test for classification
    - **Property 24: Staleness and deprecation classification**
    - **Validates: Requirements 2.1, 2.2, 2.3, 2.4, 2.7, 2.9**

  - [x] 14.6 Implement the registry client and `Scanner.scan` in `src/scanner/registry.ts` and `src/scanner/scanner.ts`
    - Full packument fetch with `AbortController` and a 10 s timeout, concurrency limit 8, per-name cache, `semver.maxSatisfying` for ranges, `unknown` with `unknownReason` on timeout, HTTP error, network error, parse failure, or unresolvable version, and `flaggedCount`
    - _Requirements: 1.1, 2.5, 2.6, 2.8, 2.9_

  - [x] 14.7 Write property test for registry failures
    - **Property 25: Registry failures yield unknown and scanning continues**
    - Use `FakeRegistryClient`
    - **Validates: Requirements 2.5, 2.6**

  - [x] 14.8 Write unit tests for the Scanner
    - Defaults (730 days, 10 s timeout), user threshold overrides the default, a manifest with no recognized fields reports zero dependencies
    - _Requirements: 1.6, 2.3, 2.4_

- [x] 15. Wire the CLI scan command
  - [x] 15.1 Implement the `scan` handler in `src/cli/cli.ts`
    - Pass `--threshold` to `Scanner.scan`, output a human summary or one JSON document with `--json`, exit 0 with no Flagged_Package and 1 otherwise, map `ManifestError` kinds to exit codes 3 (missing, invalid JSON) and 2 (unsupported name)
    - _Requirements: 9.1, 9.3, 9.7, 9.9, 9.10, 9.13, 9.14_

  - [x] 15.2 Write property test for CLI exit codes
    - **Property 28: CLI exit codes**
    - Cover both `scan` and `resurrect` using `FakeCliDeps`
    - **Validates: Requirements 9.9, 9.10, 9.11, 9.12, 9.13, 9.14, 9.16**

  - [x] 15.3 Write property test for CLI option pass-through
    - **Property 29: CLI options reach the components**
    - **Validates: Requirements 9.3, 9.4, 9.5, 9.6**

  - [x] 15.4 Write property test for CLI output channels
    - **Property 30: CLI output channels**
    - **Validates: Requirements 9.7, 9.8**

  - [x] 15.5 Write unit tests for the CLI scan path
    - Scan of a fixture manifest with no flagged packages exits 0, with one deprecated package exits 1, a missing manifest exits 3 and names the path
    - _Requirements: 1.4, 9.9, 9.10_

- [x] 16. Checkpoint - Simple phase complete
  - Ensure all tests pass, ask the user if questions arise.

### Phase 3: Stretch

- [x] 17. Implement the local web server
  - [x] 17.1 Implement `startServer` in `src/server/server.ts`, `src/server/jobs.ts`, and `src/server/sse.ts`
    - Bind to `127.0.0.1`, routes `GET /`, `/api/health`, `POST /api/scan`, `POST /api/jobs` (202, 409 when a job runs, 400 for non-npm sources), `GET /api/jobs/:id`, `GET /api/jobs/:id/events` (SSE with increasing ids, `Last-Event-ID` replay, 15 s keep-alive), and report downloads with `Content-Disposition: attachment`
    - Call only `runResurrection` and `Scanner.scan`, with no step module imports
    - _Requirements: 10.5, 11.4, 11.6, 11.8, 12.6, 13.4, 13.5_

  - [x] 17.2 Write server tests
    - `POST /api/jobs` starts one pipeline job, an SSE event arrives less than 1 second after the pipeline emits it, a second concurrent job gets 409, reconnect with `Last-Event-ID` receives missed events
    - _Requirements: 10.5, 11.4, 11.6, 11.8_

- [x] 18. Wire the CLI serve command
  - Add the `serve` command with `--port` to `src/cli/args.ts` and `src/cli/cli.ts`, start `startServer` with the real scanner and `runResurrection`, and update the usage text
  - _Requirements: 10.5, 9.13, 9.15_

- [x] 19. Implement the Dashboard
  - [x] 19.1 Implement the view-model functions in `src/web/view-models.ts`
    - `tombstonesFrom`, `progressReducer`, `reportView` (verdict text and class for `pass`, `fail`, `inconclusive`, coverage line, rows, excluded items, disclaimer, downloads)
    - _Requirements: 11.1, 11.2, 11.5, 11.7, 12.1, 12.2, 12.3, 12.4, 12.5, 12.7, 12.8_

  - [x] 19.2 Extend the Property 13 test to `reportView`
    - **Property 13: Disclaimer is always present**
    - Assert `reportView(report).disclaimer` equals the Disclaimer for every verdict
    - **Validates: Requirements 12.5**

  - [x] 19.3 Create `src/web/index.html` and `src/web/styles.css`
    - Dark Halloween theme with the CSS custom properties from the design, page title containing "Reanimator", fixed navigation to Graveyard, Progress_View, and Report_View, animations only inside `@media (prefers-reduced-motion: no-preference)`
    - _Requirements: 10.1, 10.2, 10.3, 10.4_

  - [x] 19.4 Implement `src/web/app.ts`
    - Hash routing (`#/graveyard`, `#/progress/:jobId`, `#/report/:jobId`), Graveyard with tombstones, "Resurrect" buttons, and the "No dead packages were found." message, Progress_View driven by `EventSource` and `progressReducer` with failure reasons, Report_View with the verdict badge (green, red, amber), coverage line under the badge, properties table, excluded functions, seed, Disclaimer, and JSON and Markdown download links, plus the "The Reanimator server is unreachable." banner with a health poll
    - _Requirements: 10.2, 10.6, 11.1, 11.2, 11.3, 11.4, 11.5, 11.6, 11.7, 11.8, 12.1, 12.2, 12.3, 12.4, 12.5, 12.6, 12.7, 12.8_

  - [x] 19.5 Write Dashboard DOM example tests
    - Page title contains "Reanimator", navigation links exist, empty Graveyard message, download links, unreachable-server banner when `fetch` fails, coverage line under the badge, all animations wrapped in the reduced-motion media query
    - _Requirements: 10.1, 10.2, 10.4, 10.6, 11.3, 12.6, 12.8_

  - [x] 19.6 Write the CSS contrast test
    - Compute ratios for every text and background pair in the stylesheet, including the amber `inconclusive` badge on the panel color, and assert at least 4.5:1
    - _Requirements: 10.3_

  - [x] 19.7 Write property test for the progress reducer
    - **Property 32: Progress reducer keeps four consistent steps**
    - **Validates: Requirements 11.5, 11.7**

  - [x] 19.8 Write property test for Graveyard and report view models
    - **Property 33: Graveyard and report view models show all required data**
    - **Validates: Requirements 11.1, 11.2, 12.1, 12.2, 12.3, 12.4, 12.7, 12.8**

- [x] 20. Final checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.
- [x] 21. Serve the Dashboard as browser ES modules
  - Add `tsconfig.web.json` (ES2022 modules, DOM lib) for `src/web`, exclude `src/web` from the CommonJS build, and have `scripts/build.mjs` emit ESM to `dist/web` with a `{"type":"module"}` package.json and the HTML and CSS copied alongside.
  - Verify no `require(` or `exports.` in `dist/web/*.js` and that the server serves `/`, `/app.js`, `/view-models.js` and `/styles.css`.

- [x] 22. Stage installs in their own project directory
  - Write a minimal `package.json` into the target dir before `npm install` and pass `--prefix .` with `cwd` set to that dir (a relative prefix because the Windows shell guard rejects path characters in npm arguments), so npm never installs into an ancestor project such as the Reanimator repo.
  - Unit test with a fake Sandbox asserts `package.json` exists and `cwd` is the target dir when `runNpm` is called.

### Phase 4: Dashboard Redesign and Usability (Stretch)
Phase 4 adds Requirements 14, 15, and 16. It is delivered in three review phases. Each review phase ends with a checkpoint that runs the tests and the build, starts the server, saves a headless-browser screenshot, and stops for the user's review before the next review phase starts. The order of the review phases is: the design system and shell, then the pipeline events and the instrument views, then the states, motion, responsive layout, and accessibility.
#### Review phase 1: Design system and shell
- [x] 23. Design tokens, self-hosted fonts, and the base stylesheet
  - [x] 23.1 Add the fonts under `src/web/assets/fonts`
    - Add the woff2 files `CormorantGaramond-SemiBold.woff2`, `CormorantGaramond-Bold.woff2`, `IMFellEnglish-Regular.woff2`, `JetBrainsMono-Regular.woff2`, and `JetBrainsMono-Bold.woff2` (Latin subsets from the upstream SIL OFL releases), and `licenses/OFL-CormorantGaramond.txt`, `licenses/OFL-IMFellEnglish.txt`, and `licenses/OFL-JetBrainsMono.txt` with the upstream copyright line of each family
    - _Requirements: 15.7, 15.8, 15.9_
  - [x] 23.2 Replace `src/web/styles.css` with the token-based stylesheet
    - Define the Design_Tokens of the design as custom properties on `:root`, keeping the names `bg`, `panel`, `text`, `muted`, `accent`, `pass`, `fail`, `inconclusive`, and `on-accent`, with `fail` holding the Accessible_Text_Variant
    - Add `@font-face` rules (`font-display: swap`) with system fallbacks, the type scale, the base elements, the `:focus-visible` rule, and the classes `.panel`, `.gauge`, `.badge`, `.btn`, `.table`, and `.logview` with square corners (radius at most 4px) and riveted brass frames drawn with pseudo-elements
    - Remove the candle styles, the fog, every gradient, and every border radius above 4px; keep exactly one `@media (prefers-reduced-motion: no-preference)` block (it may be empty of rules until the motion task)
    - _Requirements: 15.3, 15.4, 15.5, 15.6, 15.9, 15.10, 15.11, 15.12, 15.43, 15.48_
  - [x] 23.3 Update `src/web/index.html`
    - Keep the title, the three navigation anchors in their exact form, and the banner text; add the skip link, the `<header>` that will hold the Assembly_Line, the SVG filters for the paper grain and the brushed metal, and remove the fog element
    - _Requirements: 10.1, 10.2, 10.6, 15.2, 15.11, 15.37, 15.49_
  - [x] 23.4 Extend the CSS contrast test with the token pair table
    - **Property 44: Every Token_Pair meets its contrast ratio**
    - Keep the existing pairs, add every row of the design table (text rows at 4.5, large text, borders, focus ring, and strokes at 3), and assert that every `color:` declaration uses a token that appears in a text row
    - **Validates: Requirements 15.3, 15.4, 15.5, 15.6, 15.48**
  - [x] 23.5 Write the stylesheet rule checker and its property test
    - **Property 56: Motion and style rules hold for every stylesheet**
    - Add `cssViolations(css)` in `test/helpers/css-rules.ts` (declarations outside the single reduced-motion block, `gradient(`, `backdrop-filter`, `border-radius` above 4px, emoji, and `outline: none` without a replacement), generate stylesheets with the rules inside and outside the block, and assert the shipped `styles.css` and `index.html` have no violation
    - **Validates: Requirements 15.10, 15.11, 15.41, 15.43**
- [x] 24. Static asset serving and the build copy
  - [x] 24.1 Implement `resolveAsset` in `src/server/static.ts` and use it in `serveStatic`
    - Export `ASSET_TYPES`, `PAGE_TYPES`, and `resolveAsset`, return `null` for every unsafe or unsupported path (including an invalid percent escape, a NUL, a backslash, a `..` segment, a path outside the web root, and an asset type outside `assets`), read files as `Buffer`, and send `Content-Type`, `Content-Length`, `Cache-Control: no-cache`, and `X-Content-Type-Options: nosniff`
    - Keep the placeholder page for a missing `index.html` and the 404 for every `null`
    - _Requirements: 15.51, 15.52_
  - [x] 24.2 Write property test for asset path resolution
    - **Property 57: Asset paths resolve safely and with the right content type**
    - **Validates: Requirements 15.51, 15.52**
  - [x] 24.3 Write server tests for static assets
    - A temporary web root with a woff2, png, svg, and `assets/plates/plates.json` file is served byte for byte with the right content type, `/%2e%2e/secret`, `/..%5csecret`, a malformed escape, and a `.json` file outside `assets` give 404, and the existing `GET /` and page tests are unchanged
    - _Requirements: 15.51, 15.52_
  - [x] 24.4 Copy the assets in the build and compile the new web folders
    - Add `cpSync("src/web/assets", "dist/web/assets", { recursive: true })` to `scripts/build.mjs`, and change the `include` of `tsconfig.web.json` to `src/web/**/*.ts`
    - Add no runtime npm dependency and no framework
    - _Requirements: 15.53, 15.54_
- [x] 25. Component library
  - [x] 25.1 Implement the DOM helpers in `src/web/components.ts`
    - `panel`, `gauge`, `badge`, `button`, `dataTable`, `svgEl`, and the `SvgNode` type, using `textContent` and attribute setters only, with the classes from the stylesheet
    - _Requirements: 15.12, 15.13, 15.48_
  - [x] 25.2 Implement `gaugeAngle`, `gaugeMax`, and `patchProgress` in `src/web/view-models.ts`
    - _Requirements: 15.21, 15.41_
  - [x] 25.3 Write property test for gauge values
    - **Property 55: Gauge values are clamped and monotonic**
    - **Validates: Requirements 15.21, 15.41**
  - [x] 25.4 Write example tests for the component helpers
    - A fake document with `createElement` and `createElementNS`, the helpers set values through `textContent`, a value with markup stays text, buttons get the `.btn` class and a `type`, tables get a caption and `th` scope, and the source of `components.ts` has no `innerHTML`, `outerHTML`, or `insertAdjacentHTML`
    - _Requirements: 15.12, 15.13_
- [x] 26. Dashboard shell with the Assembly_Line bound to real step state
  - [x] 26.1 Implement `assemblyLine`, `aliveLamp`, `apparatusState`, and `arcsOn` in `src/web/view-models.ts`
    - `aliveLamp` maps the result of `apparatusState` (dormant, charging, and discharging to `unlit`, alive to `lit`, inconclusive to `sputtering`, failed to `cracked`)
    - _Requirements: 15.14, 15.15, 15.16, 15.25, 15.26, 15.42_
  - [x] 26.2 Write property test for the Assembly_Line and the Alive_Station
    - **Property 45: Assembly_Line and Alive_Station follow the job state**
    - **Validates: Requirements 15.14, 15.15, 15.16**
  - [x] 26.3 Write property test for the Apparatus state
    - **Property 46: Apparatus state is a total function of the job state**
    - **Validates: Requirements 15.25, 15.26, 15.42**
  - [x] 26.4 Render the Assembly_Line in `src/web/app.ts`
    - Keep one `ProgressState` and a `hasJob` flag for the displayed job, reset them on the Graveyard, and render the five stations and their connectors with `assemblyLine` into the header as HTML (no SVG), with the status as text, `aria-current="step"` on the running station, `data-lit` on connectors, and `data-lamp` on the Alive_Station
    - Look the header element up with `getElementById` and skip it when it is missing, so a document without it still starts
    - _Requirements: 15.14, 15.15, 15.16, 15.17_
  - [x] 26.5 Rebuild the existing views with the Component_Library
    - Build the Graveyard, Progress_View, and Report_View from `panel`, `badge`, `button`, and `dataTable`, replace the candle emoji with the step text and the station styles, and keep the existing contracts (the badge element with class `verdict` followed by the coverage line, the two download anchors, the empty Graveyard message, and the banner)
    - _Requirements: 15.1, 15.2, 15.11, 15.12, 15.13, 12.3, 12.8_
  - [x] 26.6 Update the Dashboard DOM example tests for the shell
    - Add the five stations with their status text, the Alive_Station states for pass, fail, and inconclusive reports, no emoji code point in `index.html`, `styles.css`, and `app.ts`, and keep every existing assertion
    - _Requirements: 15.2, 15.11, 15.14, 15.15_
- [x] 27. Checkpoint 1 - Design system and shell: tests, build, screenshot, and review
  - [x] 27.1 Add `scripts/screenshot.mjs`
    - Take `--url`, `--out`, `--width`, and `--height`, start the system Chrome or Edge in headless mode with `--screenshot` through `child_process` (no new dependency), create the output folder, and exit with a non-zero code and a message when no browser is found
    - Add `--resurrect <Package_Spec>` that sends `POST /api/jobs` to the server, waits until `GET /api/jobs/:id` reports a finished job, and replaces `{jobId}` in the URL, so the later checkpoints can capture real jobs
    - _Requirements: 15.2_
  - [x] 27.2 Run the checkpoint and stop for review
    - Run `npm test` and `npm run build`, start `reanimator serve`, save `reanimator-out/screenshots/phase1.png` (Graveyard at 1280 by 800), and STOP. Show the screenshot to the user and wait for their review before starting review phase 2.
    - _Requirements: 15.1, 15.2, 15.14, 15.43, 15.47_
#### Review phase 2: Pipeline events, history, and the instrument views
- [x] 28. Pipeline log events
  - [x] 28.1 Add the `log` event to `src/pipeline/events.ts`
    - Add `LogLevel` and the `{ type: "log"; step; level; message; at }` variant, add `case "log": return state` to `progressReducer`, and leave `cli.ts` unchanged because `progressLine` already ignores unknown types
    - _Requirements: 16.1, 16.7, 16.9_
  - [x] 28.2 Implement the message builders in `src/pipeline/log-messages.ts`
    - `oneLine`, `acquiredMessage`, `exportsMessage`, `testsMessage`, `compileMessage`, `patchMessage`, `patchSkippedMessage`, `excludedMessage`, `determinismMessage`, `propertyMessage`, `verdictMessage`, and `stopMessage`, each returning a one-line text of at most 300 characters from real values, with the level where it depends on the values
    - _Requirements: 16.2, 16.3, 16.5_
  - [x] 28.3 Write property test for the log messages
    - **Property 50: Log messages are built from real values and stay on one line**
    - **Validates: Requirements 16.2, 16.3, 16.5**
  - [x] 28.4 Emit the log events in `src/pipeline/pipeline.ts`
    - Add `logEvent(run, step, level, message)`, and call it from `acquireOriginal`, `analyzeStep`, `testStep`, `patchStep`, `proveStep`, and the `StopJob` branch of `runStep`, at the points in the design table, without changing the existing step events, their order, or the Prover, Patcher, and Test_Generator interfaces
    - _Requirements: 16.2, 16.3, 16.4, 16.5, 16.6_
  - [x] 28.5 Write pipeline tests for the log events
    - With the fake dependencies of `stopped-paths.test.ts` and the `cjs-pure`, `cjs-flaky`, and `dual` fixtures: the log events carry real values (version, function count, property count, patch counts, per-property counts, excluded function, verdict), stopped jobs log the stop before the `failed` step event, and filtering out the `log` events leaves exactly the old event sequence
    - Leave every existing pipeline test unchanged
    - _Requirements: 16.2, 16.4, 16.6, 16.14_
  - [x] 28.6 Write property test that log events are additive
    - **Property 49: Log events never change step state or the event order**
    - **Validates: Requirements 16.6, 16.7, 16.9, 16.10**
  - [x] 28.7 Store log events with a cap and stream them
    - In `src/server/jobs.ts` add `LOG_CAP = 500`, `logStored`, `logsDropped`, the cap notice, and `logsDropped` in the snapshot, leaving `isTerminal`, the held `done` event, and the one-running-job rule unchanged
    - In `streamEvents` of `src/server/server.ts` end the stream only after `done` or `error`, and add the SSE `event: log` through the existing `formatEvent`
    - _Requirements: 16.8, 16.10, 16.11, 16.12_
  - [x] 28.8 Write property test for the log cap
    - **Property 48: The log cap bounds stored events and counts the rest**
    - **Validates: Requirements 16.10, 16.11, 16.12**
  - [x] 28.9 Write server tests for log events
    - A `log` event arrives over SSE with its id and `event: log`, the stream stays open after a `log` event, a reconnect with `Last-Event-ID` receives the missed log and step events, and past the cap the notice and `logsDropped` appear while step and `done` events still arrive
    - _Requirements: 16.8, 16.11, 16.12, 16.14_
  - [x] 28.10 Write a CLI test that log events change nothing
    - With a fake `runResurrection` that emits log events, the stdout, stderr, `--json` output, and exit code of `resurrect` equal the output without log events
    - _Requirements: 16.7, 16.14_
- [x] 29. Record job history on the local web server
  - [x] 29.1 Add job summaries in `src/server/api-types.ts` and `src/server/jobs.ts`
    - Create `api-types.ts` with the type-only `JobStatus`, `ReportTotals`, `JobSummary` (with `totals: ReportTotals | null`), and `JobSnapshot` (extended with `startedAt`, `status`, `verdict`, `error`, and `logsDropped`), and re-export them from `jobs.ts`
    - Add `reportTotals(report)`; `createJobRunner(resurrect, now = () => new Date())` records `startedAt`, derives `status` (`running`, `finished`, `error`), `verdict` (the report verdict for a finished job, otherwise `null`), and `totals`, and `JobRunner.list()` returns summaries newest first
    - Keep the job map in memory only and add the `shortcut:` comment for the unbounded map
    - _Requirements: 14.15, 14.16, 14.17, 14.25, 15.29_
  - [x] 29.2 Add `GET /api/jobs` and the Behavior_Spec route to `src/server/server.ts`
    - Match the exact path `/api/jobs` before the `/api/jobs/` prefix route, return `JobRunner.list()`, and export `parseJobRequest` for tests
    - Add `GET /api/jobs/:id/behavior-spec` that returns the function names, parameter counts, and module format from `behavior-spec.json` in the directory of the report, with 404 until the job has finished
    - Leave `POST /api/jobs` (202, 400, 409, 413), the SSE replay, and the report downloads unchanged
    - _Requirements: 14.16, 14.29, 14.30, 15.19_
  - [x] 29.3 Write property test for job summaries
    - **Property 37: Job summaries reflect the job history**
    - Use a fake `resurrect` with scripted outcomes and an injected clock
    - **Validates: Requirements 14.15, 14.16, 14.17, 14.25**
  - [x] 29.4 Write property test for report totals
    - **Property 54: Report totals equal the report sums**
    - **Validates: Requirements 15.29, 15.32**
  - [x] 29.5 Write server tests for the job history
    - `GET /api/jobs` is empty on a new server, lists started jobs newest first with status, verdict, and totals, `GET /api/jobs/:id` includes `startedAt`, `status`, `verdict`, and `logsDropped`, a second concurrent job still gets 409, an unknown id gets 404, and the Behavior_Spec route answers 404 before the job ends and the function list after
    - _Requirements: 14.15, 14.16, 14.17, 14.23, 14.29, 15.29_
- [x] 30. Package analysis and the Anatomy_Diagram
  - [x] 30.1 Implement `anatomyFrom` and `SpecSummary` in `src/web/view-models.ts`
    - _Requirements: 15.19, 15.32_
  - [x] 30.2 Write property test for the anatomy
    - **Property 52: The function anatomy accounts for every function in the report**
    - **Validates: Requirements 15.19, 15.32**
  - [x] 30.3 Implement the SVG helpers and the Analyze Instrument in `src/web/svg/shared.ts` and `src/web/svg/analyze.ts`
    - Pure functions that return `SvgNode` trees: the microscope, the specimen slide with compared, excluded, and unprobed parts drawn with different shapes and labels, the lens state, the "No specimen yet" state, and a `<title>` and `<desc>` that state the real counts
    - _Requirements: 15.18, 15.19, 15.32, 15.50_
  - [x] 30.4 Write example tests for the Analyze Instrument tree
    - Each part state has its own shape and text, the `<desc>` contains the counts of the given anatomy, more than 24 parts show "+N more", and no part appears for an empty anatomy
    - _Requirements: 15.19, 15.50_
- [x] 31. Run view: Apparatus, Strip_Chart, patch gauge, and Certificate
  - [x] 31.1 Implement `stripChart` in `src/web/view-models.ts`
    - _Requirements: 15.20, 15.32_
  - [x] 31.2 Write property test for the strip chart geometry
    - **Property 51: Strip chart geometry follows the real property results**
    - **Validates: Requirements 15.20, 15.32**
  - [x] 31.3 Implement the Test, Patch, Prove, and Apparatus SVG builders in `src/web/svg/test.ts`, `patch.ts`, `prove.ts`, and `apparatus.ts`
    - The Test builder draws the trace with pass and fail ticks of different shapes, the Patch builder draws the stitch seam from `patchProgress`, the Prove builder draws the Certificate with verdict, coverage line, seed, Disclaimer, and the Report_Hash text (or "Computing hash..." or "Hash unavailable in this browser."), and the Apparatus builder draws each Apparatus_State with `data-state` and `data-arcs`, all with `<title>` and `<desc>` that carry the real values
    - _Requirements: 15.18, 15.20, 15.21, 15.22, 15.23, 15.24, 15.26, 15.50_
  - [x] 31.4 Implement `sha256Hex` in `src/web/view-models.ts`
    - Hash an `ArrayBuffer` with the injected `subtle.digest` and return 64 lowercase hexadecimal characters
    - _Requirements: 15.22, 15.23, 15.24_
  - [x] 31.5 Write property test for the Report_Hash
    - **Property 58: The Report_Hash is the SHA-256 of the exact bytes**
    - Compare with `createHash("sha256")` from `node:crypto`
    - **Validates: Requirements 15.22, 15.23, 15.24**
  - [x] 31.6 Render the run view in `src/web/app.ts`
    - Build the run view regions of the design (Apparatus, Analyze, Test, Patch, Prove, details, log) from the progress state and the report, with the gauges for Functions_Compared, Cases, Mismatches, and Timeout_Cases, fetch the Behavior_Spec summary for the Anatomy_Diagram once the job has finished, compute the Report_Hash over `await response.arrayBuffer()` of the `report.json` download, and keep the "Not sealed yet" Certificate while no report exists
    - Add `createElementNS` to the fake document of the Dashboard DOM tests
    - _Requirements: 15.18, 15.19, 15.20, 15.21, 15.22, 15.23, 15.24, 15.25, 15.26, 15.30, 15.32, 14.39_
  - [x] 31.7 Write example tests for the Instrument trees
    - The Strip_Chart has one tick for each property with the right shapes, the Patch seam follows the step state, the Certificate shows the verdict, coverage, seed, Disclaimer, and both hash texts including the "not a digital signature" sentence, the Apparatus has the right `data-state` and `data-arcs` for each state, a stopped report shows the Disclaimer, and PASS appears only for a `pass` report
    - _Requirements: 15.20, 15.21, 15.22, 15.23, 15.26, 15.50, 14.38, 14.39_
- [x] 32. Mismatch details: view models
  - [x] 32.1 Implement `formatWire` and `formatOutcome` in `src/web/view-models.ts`
    - Add `DETAIL_CAP`, `MAX_VALUE_LENGTH`, and `SHORTENED_MARKER`, format every tagged form of `Wire` without runtime imports from `src/wire`, never throw, and shorten text longer than the maximum length
    - _Requirements: 14.13, 14.14_
  - [x] 32.2 Implement `propertyDetails` and extend `reportView` with `details`
    - Merge the `cjs` and `esm` records ordered by case index then entry point, keep the first `DETAIL_CAP` mismatches and timeouts, and compute the not-shown counts from the exact property totals
    - Add `MismatchView`, `TimeoutView`, and `PropertyDetailView`, and keep every existing `ReportView` field unchanged
    - _Requirements: 14.9, 14.10, 14.11, 14.12_
  - [x] 32.3 Write property test for value formatting
    - **Property 36: Values are shown as bounded text**
    - **Validates: Requirements 14.13, 14.14**
  - [x] 32.4 Write property test for detail capping
    - **Property 35: Mismatch and timeout details are capped and complete**
    - **Validates: Requirements 14.9, 14.10, 14.11, 14.12**
- [x] 33. Resurrect by name
  - [x] 33.1 Implement `isNpmPackageSpec` and `validateResurrectForm` in `src/web/view-models.ts`
    - Add `ResurrectFormFields`, `JobRequest`, and `ResurrectFormResult`, copy the `NAME_PATTERN`, `VERSION_PATTERN`, and last-`@` split rules from `src/package/package-source.ts` (a browser module cannot import that file), accept only safe integers for `seed` and `runs`, and leave blank optional fields out of the request
    - Use the messages from the design, including the one that states only npm is supported
    - _Requirements: 14.2, 14.3, 14.4, 14.5, 14.6, 14.7_
  - [x] 33.2 Write property test for form validation
    - **Property 34: Resurrect form validation agrees with the server rules**
    - Compare against `parsePackageSpec` and the exported `parseJobRequest`
    - **Validates: Requirements 14.2, 14.3, 14.4, 14.5, 14.6, 14.7**
  - [x] 33.3 Render the Resurrect_Form and the shared `submitJob` in `src/web/app.ts`
    - Extend `parseRoute` with `#/graveyard/new` and `focusForm`, render the form with `validateResurrectForm` and the Component_Library, add the single `submitJob` function used by the form and the tombstone buttons, and navigate to `#/progress/<jobId>` on 202
    - A failed response shows the server message as before. The mapped messages arrive with task 38.2.
    - Update the existing `parseRoute` tests for the `focusForm` field
    - _Requirements: 14.1, 14.2, 14.3, 14.4, 14.5, 14.7, 14.8, 14.37_
- [x] 34. History, restore, and log view models
  - [x] 34.1 Implement `historyView`, `progressFromSnapshot`, and `reportAvailability` in `src/web/view-models.ts`
    - Add `HistoryItemView` and `ReportAvailability`, import `JobSummary` and `JobSnapshot` as types from `src/server/api-types.ts`, and reuse the verdict text and class tables of `reportView`
    - _Requirements: 14.18, 14.19, 14.20, 14.21, 14.22, 14.24_
  - [x] 34.2 Write property test for the history view
    - **Property 38: History view model lists every job with correct links**
    - **Validates: Requirements 14.18, 14.19, 14.20**
  - [x] 34.3 Write property test for restoring a job
    - **Property 39: A restored job matches the job as watched**
    - Build the snapshot with the job runner from scripted events
    - **Validates: Requirements 14.21, 14.22, 14.24**
  - [x] 34.4 Implement `ledgerTotals` and `shelfJars` in `src/web/view-models.ts`
    - _Requirements: 15.27, 15.28, 15.30, 15.32_
  - [x] 34.5 Write property test for the ledger totals and the shelf
    - **Property 53: Ledger totals and the shelf equal the data totals**
    - **Validates: Requirements 15.27, 15.28, 15.30, 15.32**
  - [x] 34.6 Implement `logLines` and `filterLogs` in `src/web/view-models.ts`
    - _Requirements: 15.33, 15.34_
  - [x] 34.7 Write property test for the log filter
    - **Property 47: The log filter keeps exactly the matching lines in order**
    - **Validates: Requirements 15.33, 15.34**
  - [x] 34.8 Implement `logView` in `src/web/components.ts` and the jar and shelf SVG in `src/web/svg/jar.ts`
    - `logView` renders monospace text lines through `textContent`, a fieldset of level and step checkboxes, the "N of M lines shown" status, the pinned-to-newest behavior with a "Jump to newest" button, and the dropped-lines text
    - The shelf builder draws a glowing, cracked, dim, or warming jar for each `Jar` with its text label and a link, and the totals gauges
    - _Requirements: 15.28, 15.30, 15.31, 15.33, 15.34, 15.35, 15.36_
- [x] 35. Wire the history ledger, the restore flow, the log view, and the mismatch details
  - [x] 35.1 Render the Ledger, the Specimen_Shelf, and the History_List in the Graveyard
    - Load `GET /api/jobs`, render `historyView` as the Ledger (`dataTable` with the totals row of `ledgerTotals`) and the shelf of `shelfJars`, show the empty message of Requirement 14.20, and put the Resurrect_Form first, then the scan control with the tombstones, then the Ledger and the shelf
    - _Requirements: 14.18, 14.19, 14.20, 15.27, 15.28, 15.30, 15.31_
  - [x] 35.2 Restore the Progress_View and the Report_View and show the Log_View
    - Fetch `GET /api/jobs/:id` first, show the `unknown job` message with a link to the Graveyard on 404, render `progressFromSnapshot`, open the `EventSource` for a running job and, for the Log_View, for a finished job (the stream replays and ends), listen for `log` events without closing on them, and show the dropped count from `logsDropped`
    - Render the Report_View from `reportAvailability` (ready, not-ready with a Progress_View link, failed with the error text)
    - _Requirements: 14.21, 14.22, 14.23, 14.24, 15.33, 15.34, 15.35, 15.36, 16.13_
  - [x] 35.3 Render the mismatch details and the report links
    - One `<details>` block for each `PropertyDetailView` (mismatch table, timeout list, "N more not shown"), all values through `textContent`, the Disclaimer on every Report_View, and the links "Back to Graveyard" and "Start a new resurrection"
    - _Requirements: 14.9, 14.10, 14.11, 14.12, 14.13, 14.14, 14.37, 14.38_
  - [x] 35.4 Extend the Dashboard DOM example tests
    - Cover the History_List and its empty message, the Ledger totals row, the shelf jars and their link names, reload on `#/progress/<id>` and `#/report/<id>` with a fake `fetch`, the unknown, running, and errored job messages, a mismatch input of `<img src=x onerror=alert(1)>` rendered as text, the "not shown" line, the log lines, filters, and the dropped-lines text, the navigation links, and a source scan that finds no `innerHTML`, `outerHTML`, or `insertAdjacentHTML` in `app.ts`
    - _Requirements: 14.9, 14.13, 14.18, 14.19, 14.20, 14.21, 14.22, 14.23, 14.24, 14.37, 14.38, 15.27, 15.28, 15.33, 15.34, 15.36_
- [x] 36. Checkpoint 2 - Events, history, and instruments: tests, build, screenshot, and review
  - Run `npm test` and `npm run build`, start `reanimator serve`, run a real job with `scripts/screenshot.mjs --resurrect <Package_Spec>`, save `reanimator-out/screenshots/phase2-report.png` (the run view of the finished job), `phase2-graveyard.png` (Ledger and shelf), and `phase2-log.png`, and STOP. Show the screenshots to the user and wait for their review before starting review phase 3.
  - _Requirements: 15.19, 15.20, 15.21, 15.22, 15.28, 15.33, 16.13_
#### Review phase 3: States, motion, responsive layout, accessibility, and plates
- [x] 37. Clearer states and errors: view models
  - [x] 37.1 Implement `describeStop` and `describeApiError` in `src/web/view-models.ts`
    - Add `StopNotice`, `ApiFailure`, and `ApiErrorNotice`, and follow the two mapping tables in the design (phrase matching for package not found, no testable exports, and already dual)
    - Add the `shortcut:` comment for the phrase matching
    - _Requirements: 14.23, 14.29, 14.30, 14.31, 14.32, 14.33, 14.34, 14.35_
  - [x] 37.2 Implement `requestReducer`, `controlsDisabled`, and `busyMessage`
    - Add `RequestState` and `RequestAction`, with "Starting resurrection..." and "Scanning..." as the busy messages
    - _Requirements: 14.26, 14.27, 14.28_
  - [x] 37.3 Extend `reportView` with `stopNotice`
    - `stopNotice` is `describeStop` of `report.stoppedAt` for the report package, and `null` when the report did not stop
    - _Requirements: 14.35, 14.36, 14.38_
  - [x] 37.4 Write property test for stop notices
    - **Property 40: Stop notices explain why a job stopped**
    - **Validates: Requirements 14.32, 14.33, 14.34, 14.35**
  - [x] 37.5 Write property test for API failure messages
    - **Property 41: API failures map to specific messages**
    - **Validates: Requirements 14.23, 14.29, 14.30, 14.31**
  - [x] 37.6 Write property test for in-flight controls
    - **Property 42: Controls are disabled exactly while a request is in flight**
    - **Validates: Requirements 14.26, 14.27, 14.28**
  - [x] 37.7 Write property test that the Report_View never overstates the verdict
    - **Property 43: The Report_View never overstates the verdict**
    - Build reports with `buildReport` and `buildStoppedReport`
    - **Validates: Requirements 14.36, 14.38, 14.39**
  - [x] 37.8 Write unit tests for real pipeline reasons
    - Feed the messages of `NpmPackageNotFoundError`, `PackageNotFoundError`, `NoTestableExportsError`, and `patchStopReason` through `describeStop`, so a wording change in the pipeline fails a test
    - _Requirements: 14.32, 14.33, 14.34_
- [x] 38. Empty, loading, and error states
  - [x] 38.1 Implement the state figures in `src/web/svg/states.ts` and their styles
    - The empty laboratory table, the warming machine (tubes at a mid glow, no rotating element), and the failed experiment (a cracked flask), as pure `SvgNode` builders with text alternatives, and the classes for the `role="status"` and `role="alert"` blocks
    - _Requirements: 15.44, 15.45, 15.46, 15.50_
  - [x] 38.2 Wire the states, the in-flight guard, and the error messages in `src/web/app.ts`
    - Wire `requestReducer` into one `applyBusy` function (disable the file input, every "Resurrect" button, and the submit button, set `aria-busy`, show `busyMessage` with the warming machine) for the scan request, the job start request, and the report load, including failures
    - Show the `describeApiError` messages (409 with a link to the running job found through `GET /api/jobs`, unsupported source, unreachable server) next to the control that was used, show the Stop_Notice under a failed step and in the Report_View with the Verdict and the Disclaimer, show the empty table for an empty Graveyard, an empty history, and no job, and show the failed experiment for an API error or a job error
    - Use `textContent` through the existing `el` helper only
    - _Requirements: 14.26, 14.27, 14.28, 14.29, 14.30, 14.31, 14.32, 14.33, 14.34, 14.35, 14.36, 14.38, 15.44, 15.45, 15.46_
  - [x] 38.3 Extend the Dashboard DOM example tests for states and errors
    - The Resurrect_Form messages and request body, the shared in-flight guard and disabled controls (enabled again after a failure), the 409 link, the unsupported-source and unreachable messages next to the control, the Stop_Notice with the Verdict and the Disclaimer, the empty, warming, and failed experiment figures with no spinner element, and the unknown, running, and errored job messages
    - _Requirements: 14.1, 14.26, 14.27, 14.28, 14.29, 14.30, 14.31, 14.36, 14.38, 15.44, 15.45, 15.46_
- [x] 39. Motion
  - [x] 39.1 Add the motion rules to the single reduced-motion block and set the state attributes
    - Add the needle, arc, tube flicker, connector, Alive lamp, and warming rules of the design table inside `@media (prefers-reduced-motion: no-preference)`, and set `data-arcs`, `data-state`, `data-lit`, `data-lamp`, `data-active`, and the `--angle` property from the pure models in `app.ts`
    - _Requirements: 15.16, 15.41, 15.42, 15.43, 15.45_
  - [x] 39.2 Extend the reduced-motion and attribute tests
    - Assert that every `animation`, `transition`, `@keyframes`, and `scroll-behavior` is inside the one reduced-motion block, that the block contains each rule of the design table, that no `rotate` keyframe exists, that `data-arcs` is `on` exactly for `charging` and `discharging`, and that the existing reduced-motion test still passes
    - _Requirements: 10.4, 15.41, 15.42, 15.43_
- [x] 40. Responsive pass
  - [x] 40.1 Add the breakpoints to `src/web/styles.css`
    - Mobile (below 640px, down to 320px), tablet (640px to 1023px), and desktop (1024px and wider) layouts of the design, the vertical Assembly_Line on mobile, scroll containers with `tabindex="0"` for tables and the log, a 44px target size for controls, and no horizontal page scroll
    - _Requirements: 15.17, 15.47_
  - [x] 40.2 Write tests for the responsive rules and the region order
    - The stylesheet has the three layouts at 640px and 1024px, the Assembly_Line stacks below 640px, the run view regions are in the order of the design, and scroll containers have `tabindex` and `aria-label`
    - _Requirements: 15.17, 15.47, 15.49_
- [x] 41. Accessibility pass
  - [x] 41.1 Extend the contrast tests to every class in the stylesheet
    - Every `color:` and `background` pair in the stylesheet, the badge and button states (including disabled), the verdict colors on parchment, the focus ring, and the instrument strokes are in the token pair table, and the test fails for a pair that is not
    - _Requirements: 10.3, 15.4, 15.5, 15.48_
  - [x] 41.2 Write keyboard, semantics, and text alternative tests
    - The skip link is the first focusable element, every control is a native control or has `tabindex`, `:focus-visible` is defined and no `outline: none` remains without a replacement, the Assembly_Line is a labelled ordered list with `aria-current`, every Instrument SVG has `role="img"` or `aria-hidden`, and the `<title>` and `<desc>` of each contain the real values of the data it was built from
    - _Requirements: 15.48, 15.49, 15.50_
- [x] 42. Optional engraving plates
  - [x] 42.1 Implement `parsePlates` in `src/web/view-models.ts`
    - _Requirements: 15.38, 15.39, 15.40_
  - [x] 42.2 Write property test for the plate manifest
    - **Property 59: Plate manifests are validated and never break the Dashboard**
    - **Validates: Requirements 15.38, 15.39, 15.40**
  - [x] 42.3 Load the plates in `src/web/app.ts`
    - Fetch `assets/plates/plates.json` at start, render a `figure` with the `img`, the title, creator, source link, rights, and attribution beside the Instrument of each valid Plate, and render nothing for a 404, a network error, or an empty list
    - _Requirements: 15.38, 15.39, 15.40_
  - [x] 42.4 Write example tests for the plate loader
    - No `figure.plate` and a complete Dashboard when the manifest is missing, invalid, or empty, one figure with its attribution text for a valid manifest, and no request outside the origin
    - _Requirements: 15.7, 15.38, 15.39, 15.40_
- [x] 43. Final checkpoint - Ensure all tests pass and verify the Dashboard in a real browser
  - Run `npm test` and `npm run build`, start `reanimator serve`, and check in a real browser: scan and start by name, progress, reload on the progress and report addresses, a mismatch report, a missing package, an already-dual package, a second job while one runs, and a stopped server, and check the instruments, the Ledger and the shelf, the log filters, the keyboard path, and reduced motion
  - Save screenshots of a finished job at desktop (1280 by 800), tablet (820 by 1180), and mobile (390 by 844) to `reanimator-out/screenshots/final-desktop.png`, `final-tablet.png`, and `final-mobile.png` with `scripts/screenshot.mjs`. Ask the user if questions arise.
  - _Requirements: 15.17, 15.43, 15.47, 15.48, 15.49_
## Notes

- Tasks marked with `*` are optional and can be skipped for a faster MVP. Required property tests (1, 3, 5, 6, 7, 10, 12, 13, 17, 18, 19, 20, 26) are not optional.
- Tasks 23 to 43 add Requirements 14, 15, and 16 in three review phases: tasks 23 to 27 (design system and shell), 28 to 36 (pipeline events, history, and instrument views), and 37 to 43 (states, motion, responsive layout, accessibility, plates, and the final check). Tasks 27 and 36 are checkpoints that save screenshots and stop for the user's review before the next review phase starts.
- Properties 34 to 59 are optional by priority (see the design, Required and Optional Property Tests). Like the other optional property tests in this list they carry no `*` marker.
- The earlier Requirement 14 tasks were redistributed: old 23 is now 29; old 24 is 33 (the form view model and, from old 28.2, the form UI in 33.3); old 25 is 32 (the rendering from old 28.3 is in 35.3); old 26 is 34 (the wiring from old 28.2 and 28.3 is in 35.1 and 35.2); old 27 is 37; old 28.2 and 28.3 are split across 33.3, 35.1 to 35.3, and 38.2; old 28.4 is 35.4 and 38.3; old 28.5 is 39.2 and 41.1; old 28.1 (extend `styles.css`) is dropped because the stylesheet is replaced in 23.2 and the state styles are in 38.1; old 29 is 43. Every criterion of Requirement 14 is still referenced by at least one task.
- Existing tests keep their assertions. `css-contrast.test.ts` keeps working because the old token names stay, and `dashboard-dom.test.ts` keeps its title, anchor, banner, and reduced-motion checks. Only structural changes that Requirements 14 and 15 force are made in place: the fake document gains `createElementNS` (31.6), the report links and `parseRoute` expectations change (33.3, 35.3), and the report view gains the new regions.
- No test or fixture uses mock data in product code. Fixture reports and summaries exist only inside tests, and the Dashboard shows a "no data" state when data is missing (Requirement 15.32).
- Property 3 and Property 13 are each implemented in two steps because their halves depend on components built in different tasks (6.3 with 8.6, and 9.6 with 19.2).
- Properties 28 to 30 cover both `scan` and `resurrect`, so they are placed after the `scan` handler is wired (tasks 15.2 to 15.4).
- Each task references specific requirements for traceability. Checkpoints ensure incremental validation.
- Property tests validate universal correctness properties. Unit and end-to-end tests validate specific examples and edge cases.
- The Sandbox is not a security boundary. Run Reanimator on untrusted packages only inside a disposable environment such as a container or a virtual machine.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2.1"] },
    { "id": 2, "tasks": ["2.2", "3.1"] },
    { "id": 3, "tasks": ["3.2", "3.3"] },
    { "id": 4, "tasks": ["3.4", "3.5", "4.1"] },
    { "id": 5, "tasks": ["4.2", "4.3", "5.1"] },
    { "id": 6, "tasks": ["5.2"] },
    { "id": 7, "tasks": ["5.3", "5.4", "5.5", "6.1"] },
    { "id": 8, "tasks": ["6.2", "6.3", "6.4"] },
    { "id": 9, "tasks": ["6.5", "6.6", "7.1"] },
    { "id": 10, "tasks": ["7.2", "7.3", "7.4", "7.5"] },
    { "id": 11, "tasks": ["7.6", "7.7"] },
    { "id": 12, "tasks": ["7.8", "7.9", "8.1"] },
    { "id": 13, "tasks": ["8.2", "8.3"] },
    { "id": 14, "tasks": ["8.4", "8.5"] },
    { "id": 15, "tasks": ["8.6", "8.7", "8.8", "8.9", "8.10"] },
    { "id": 16, "tasks": ["9.1"] },
    { "id": 17, "tasks": ["9.2", "9.3", "9.4"] },
    { "id": 18, "tasks": ["9.5", "9.6", "9.7"] },
    { "id": 19, "tasks": ["10.1"] },
    { "id": 20, "tasks": ["10.2", "10.3", "10.4"] },
    { "id": 21, "tasks": ["10.5", "10.6", "10.7", "10.8", "10.9", "10.10", "10.11"] },
    { "id": 22, "tasks": ["11.1"] },
    { "id": 23, "tasks": ["11.2"] },
    { "id": 24, "tasks": ["11.3"] },
    { "id": 25, "tasks": ["11.4", "11.5"] },
    { "id": 26, "tasks": ["12"] },
    { "id": 27, "tasks": ["13.1"] },
    { "id": 28, "tasks": ["13.2"] },
    { "id": 29, "tasks": ["14.1"] },
    { "id": 30, "tasks": ["14.2", "14.3", "14.4"] },
    { "id": 31, "tasks": ["14.5", "14.6"] },
    { "id": 32, "tasks": ["14.7", "14.8"] },
    { "id": 33, "tasks": ["15.1"] },
    { "id": 34, "tasks": ["15.2", "15.3", "15.4", "15.5"] },
    { "id": 35, "tasks": ["16"] },
    { "id": 36, "tasks": ["17.1"] },
    { "id": 37, "tasks": ["17.2", "18"] },
    { "id": 38, "tasks": ["19.1"] },
    { "id": 39, "tasks": ["19.2", "19.3"] },
    { "id": 40, "tasks": ["19.4"] },
    { "id": 41, "tasks": ["19.5", "19.6"] },
    { "id": 42, "tasks": ["19.7", "19.8"] },
    { "id": 43, "tasks": ["20"] },
    { "id": 44, "tasks": ["21"] },
    { "id": 45, "tasks": ["22"] },
    { "id": 46, "tasks": ["23.1", "24.1", "25.2", "26.1", "27.1"] },
    { "id": 47, "tasks": ["23.2", "24.2", "24.3", "24.4", "25.3", "26.2", "26.3"] },
    { "id": 48, "tasks": ["23.3", "23.4", "23.5", "25.1"] },
    { "id": 49, "tasks": ["25.4", "26.4"] },
    { "id": 50, "tasks": ["26.5"] },
    { "id": 51, "tasks": ["26.6"] },
    { "id": 52, "tasks": ["27.2"] },
    { "id": 53, "tasks": ["28.1", "30.1", "31.1", "31.4", "32.1", "33.1"] },
    { "id": 54, "tasks": ["28.2", "28.7", "28.10", "30.2", "30.3", "31.2", "31.5", "32.2", "32.3", "33.3", "34.6"] },
    { "id": 55, "tasks": ["28.3", "28.4", "28.6", "28.8", "28.9", "29.1", "30.4", "31.3", "32.4", "34.7"] },
    { "id": 56, "tasks": ["28.5", "29.2", "29.3", "29.4", "31.7", "34.1", "34.4"] },
    { "id": 57, "tasks": ["29.5", "31.6", "33.2", "34.2", "34.3", "34.5", "34.8"] },
    { "id": 58, "tasks": ["35.1", "35.2"] },
    { "id": 59, "tasks": ["35.3"] },
    { "id": 60, "tasks": ["35.4"] },
    { "id": 61, "tasks": ["36"] },
    { "id": 62, "tasks": ["37.1", "37.2", "38.1", "42.1"] },
    { "id": 63, "tasks": ["37.3", "37.4", "37.5", "37.6", "37.8", "42.2"] },
    { "id": 64, "tasks": ["37.7", "38.2"] },
    { "id": 65, "tasks": ["38.3", "39.1", "40.1", "42.3"] },
    { "id": 66, "tasks": ["39.2", "40.2", "41.1", "41.2", "42.4"] },
    { "id": 67, "tasks": ["43"] }
  ]
}
```
