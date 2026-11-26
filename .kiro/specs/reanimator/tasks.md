# Implementation Plan: Reanimator

## Overview

Reanimator is built in TypeScript in three phases that follow the requirement priorities and the design's Build Order.

1. **MVP** (Requirements 3 to 9 and 13): project setup, wire codec, Sandbox, PackageSource, Analyzer, Test_Generator, Patcher, Prover, report generator, Resurrection_Pipeline, and the CLI `resurrect` command with `--help`, usage, exit codes, and the Sandbox warning.
2. **Simple** (Requirements 1 and 2): Scanner (manifest parsing, registry client, classification) and the CLI `scan` command.
3. **Stretch** (Requirements 10 to 12): local web server with SSE, Dashboard (Graveyard, Progress_View, Report_View), and the CLI `serve` command.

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

- [ ] 14. Implement the Scanner
  - [ ] 14.1 Implement manifest parsing in `src/scanner/manifest.ts`
    - `parseManifest` for `package.json` (three dependency fields) and `package-lock.json` (lockfileVersion 1, 2, 3), de-duplicate by `name@version`, `ManifestError` (`missing`, `invalid-json`, `unsupported-name`), accept only the base names `package.json` and `package-lock.json`
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 2.8_

  - [ ]* 14.2 Write property test for manifest extraction
    - **Property 22: Manifest extraction and de-duplication**
    - **Validates: Requirements 1.1, 1.2, 1.3, 1.6, 2.8**

  - [ ]* 14.3 Write property test for manifest rejection
    - **Property 23: Invalid manifests are rejected with the path**
    - **Validates: Requirements 1.4, 1.5, 1.7**

  - [ ] 14.4 Implement `classify` in `src/scanner/scanner.ts`
    - Constants `DEFAULT_STALENESS_DAYS` (730) and `REGISTRY_TIMEOUT_MS` (10 000), `deprecated` and `stale` reasons (stale only when strictly more than the threshold), `lastPublish` from per-version `time` entries
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.7, 2.9_

  - [ ]* 14.5 Write property test for classification
    - **Property 24: Staleness and deprecation classification**
    - **Validates: Requirements 2.1, 2.2, 2.3, 2.4, 2.7, 2.9**

  - [ ] 14.6 Implement the registry client and `Scanner.scan` in `src/scanner/registry.ts` and `src/scanner/scanner.ts`
    - Full packument fetch with `AbortController` and a 10 s timeout, concurrency limit 8, per-name cache, `semver.maxSatisfying` for ranges, `unknown` with `unknownReason` on timeout, HTTP error, network error, parse failure, or unresolvable version, and `flaggedCount`
    - _Requirements: 1.1, 2.5, 2.6, 2.8, 2.9_

  - [ ]* 14.7 Write property test for registry failures
    - **Property 25: Registry failures yield unknown and scanning continues**
    - Use `FakeRegistryClient`
    - **Validates: Requirements 2.5, 2.6**

  - [ ]* 14.8 Write unit tests for the Scanner
    - Defaults (730 days, 10 s timeout), user threshold overrides the default, a manifest with no recognized fields reports zero dependencies
    - _Requirements: 1.6, 2.3, 2.4_

- [ ] 15. Wire the CLI scan command
  - [ ] 15.1 Implement the `scan` handler in `src/cli/cli.ts`
    - Pass `--threshold` to `Scanner.scan`, output a human summary or one JSON document with `--json`, exit 0 with no Flagged_Package and 1 otherwise, map `ManifestError` kinds to exit codes 3 (missing, invalid JSON) and 2 (unsupported name)
    - _Requirements: 9.1, 9.3, 9.7, 9.9, 9.10, 9.13, 9.14_

  - [ ]* 15.2 Write property test for CLI exit codes
    - **Property 28: CLI exit codes**
    - Cover both `scan` and `resurrect` using `FakeCliDeps`
    - **Validates: Requirements 9.9, 9.10, 9.11, 9.12, 9.13, 9.14, 9.16**

  - [ ]* 15.3 Write property test for CLI option pass-through
    - **Property 29: CLI options reach the components**
    - **Validates: Requirements 9.3, 9.4, 9.5, 9.6**

  - [ ]* 15.4 Write property test for CLI output channels
    - **Property 30: CLI output channels**
    - **Validates: Requirements 9.7, 9.8**

  - [ ]* 15.5 Write unit tests for the CLI scan path
    - Scan of a fixture manifest with no flagged packages exits 0, with one deprecated package exits 1, a missing manifest exits 3 and names the path
    - _Requirements: 1.4, 9.9, 9.10_

- [ ] 16. Checkpoint - Simple phase complete
  - Ensure all tests pass, ask the user if questions arise.

### Phase 3: Stretch

- [ ] 17. Implement the local web server
  - [ ] 17.1 Implement `startServer` in `src/server/server.ts`, `src/server/jobs.ts`, and `src/server/sse.ts`
    - Bind to `127.0.0.1`, routes `GET /`, `/api/health`, `POST /api/scan`, `POST /api/jobs` (202, 409 when a job runs, 400 for non-npm sources), `GET /api/jobs/:id`, `GET /api/jobs/:id/events` (SSE with increasing ids, `Last-Event-ID` replay, 15 s keep-alive), and report downloads with `Content-Disposition: attachment`
    - Call only `runResurrection` and `Scanner.scan`, with no step module imports
    - _Requirements: 10.5, 11.4, 11.6, 11.8, 12.6, 13.4, 13.5_

  - [ ]* 17.2 Write server tests
    - `POST /api/jobs` starts one pipeline job, an SSE event arrives less than 1 second after the pipeline emits it, a second concurrent job gets 409, reconnect with `Last-Event-ID` receives missed events
    - _Requirements: 10.5, 11.4, 11.6, 11.8_

- [ ] 18. Wire the CLI serve command
  - Add the `serve` command with `--port` to `src/cli/args.ts` and `src/cli/cli.ts`, start `startServer` with the real scanner and `runResurrection`, and update the usage text
  - _Requirements: 10.5, 9.13, 9.15_

- [ ] 19. Implement the Dashboard
  - [ ] 19.1 Implement the view-model functions in `src/web/view-models.ts`
    - `tombstonesFrom`, `progressReducer`, `reportView` (verdict text and class for `pass`, `fail`, `inconclusive`, coverage line, rows, excluded items, disclaimer, downloads)
    - _Requirements: 11.1, 11.2, 11.5, 11.7, 12.1, 12.2, 12.3, 12.4, 12.5, 12.7, 12.8_

  - [ ] 19.2 Extend the Property 13 test to `reportView`
    - **Property 13: Disclaimer is always present**
    - Assert `reportView(report).disclaimer` equals the Disclaimer for every verdict
    - **Validates: Requirements 12.5**

  - [ ] 19.3 Create `src/web/index.html` and `src/web/styles.css`
    - Dark Halloween theme with the CSS custom properties from the design, page title containing "Reanimator", fixed navigation to Graveyard, Progress_View, and Report_View, animations only inside `@media (prefers-reduced-motion: no-preference)`
    - _Requirements: 10.1, 10.2, 10.3, 10.4_

  - [ ] 19.4 Implement `src/web/app.ts`
    - Hash routing (`#/graveyard`, `#/progress/:jobId`, `#/report/:jobId`), Graveyard with tombstones, "Resurrect" buttons, and the "No dead packages were found." message, Progress_View driven by `EventSource` and `progressReducer` with failure reasons, Report_View with the verdict badge (green, red, amber), coverage line under the badge, properties table, excluded functions, seed, Disclaimer, and JSON and Markdown download links, plus the "The Reanimator server is unreachable." banner with a health poll
    - _Requirements: 10.2, 10.6, 11.1, 11.2, 11.3, 11.4, 11.5, 11.6, 11.7, 11.8, 12.1, 12.2, 12.3, 12.4, 12.5, 12.6, 12.7, 12.8_

  - [ ]* 19.5 Write Dashboard DOM example tests
    - Page title contains "Reanimator", navigation links exist, empty Graveyard message, download links, unreachable-server banner when `fetch` fails, coverage line under the badge, all animations wrapped in the reduced-motion media query
    - _Requirements: 10.1, 10.2, 10.4, 10.6, 11.3, 12.6, 12.8_

  - [ ]* 19.6 Write the CSS contrast test
    - Compute ratios for every text and background pair in the stylesheet, including the amber `inconclusive` badge on the panel color, and assert at least 4.5:1
    - _Requirements: 10.3_

  - [ ]* 19.7 Write property test for the progress reducer
    - **Property 32: Progress reducer keeps four consistent steps**
    - **Validates: Requirements 11.5, 11.7**

  - [ ]* 19.8 Write property test for Graveyard and report view models
    - **Property 33: Graveyard and report view models show all required data**
    - **Validates: Requirements 11.1, 11.2, 12.1, 12.2, 12.3, 12.4, 12.7, 12.8**

- [ ] 20. Final checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster MVP. Required property tests (1, 3, 5, 6, 7, 10, 12, 13, 17, 18, 19, 20, 26) are not optional.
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
    { "id": 43, "tasks": ["20"] }
  ]
}
```
