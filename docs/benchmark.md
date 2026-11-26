# Benchmark: three real abandoned npm packages

Run date: 2026-11-26. Reanimator 0.1.0, built with `npm run build` from this repository.

> **Random testing is evidence, not formal proof.** Every result below comes from comparing the original and patched versions on the same seeded random inputs. A `pass` means no difference was observed on those inputs. It does not prove the versions are equivalent on all inputs.

## How the runs were done

The Sandbox is not a security boundary, so every run happened inside a disposable Docker container (Docker 29.9.3, image `node:20-slim`). Package code never ran on the host.

```
docker run --rm --read-only --tmpfs /tmp --user node \
  -e HOME=/tmp -e npm_config_cache=/tmp/npmcache \
  --cap-drop ALL --security-opt no-new-privileges \
  -v <repo>:/app:ro -v <repo>/.tmp-bench:/out -w /tmp \
  node:20-slim node /app/dist/cli/main.js resurrect <name>@<version> --seed 12345 --out /out/<name> --json
```

- `--rm`: the container is deleted after each run.
- The repository is mounted read-only. The only writable mounts are `/out` (the job output directory) and an in-memory `/tmp`.
- No secrets, no home directory and no Docker socket were mounted. The container ran as the unprivileged `node` user with all capabilities dropped.
- Install scripts stayed disabled: Reanimator always installs with `--ignore-scripts`.
- The packages ran one at a time. An earlier batch attempt was discarded because I deleted its output directory while a container was still writing to it, which caused an internal `ENOENT` error during the patch step. That error came from the deleted directory, not from the tool or the package. All results below come from the clean sequential reruns.
- The job output directories, including the installed package copies, were deleted after the results were recorded. The numbers below were copied from the JSON reports the runs printed.

## Package selection

All facts were checked with `npm view` on 2026-11-26.

| Package | Version | Latest publish | Deprecated | `type` / `exports` | Runtime dependencies |
|---|---|---|---|---|---|
| left-pad | 1.3.0 | 2018-04-09 | yes: "use String.prototype.padStart()" | neither field (CommonJS, `main: index.js`) | none |
| dashify | 2.0.0 | 2018-11-20 | no | neither field (CommonJS, `main: index.js`) | none |
| ordinal | 1.0.3 | 2019-05-02 | no | neither field (CommonJS, `main: index.js`) | none |

Why each package was chosen:

- **left-pad@1.3.0**: deprecated, and its last version was published more than 730 days ago. It is CommonJS-only, ships `index.d.ts`, and exports one pure padding function. The declared types let the Analyzer build typed generators (`string | number`, `number`, `string | number`).
- **dashify@2.0.0**: last published more than 730 days ago. It is CommonJS-only and exports one pure string function (`str`, `options`). It has no type declarations, so it tests the `unknown` (`fc.jsonValue()`) input path.
- **ordinal@1.0.3**: last published more than 730 days ago. It is CommonJS-only and exports a pure function plus an attached `indicator` helper. That gives two exported functions, so N of M counts more than one function.

## Results

All three runs used seed `12345` (`seedSource: user`) and the default 100 runs per property. Each run printed exactly one JSON document to stdout and the Sandbox warning plus step progress to stderr, and exited with code 0.

| Package | Seed | Runs | Verdict | Functions compared | Mismatches | Timeouts | Excluded flaky functions | Stopped step |
|---|---|---|---|---|---|---|---|---|
| left-pad@1.3.0 | 12345 | 100 | pass | 1 of 1 | 0 | 0 | none | none (`stoppedAt: null`) |
| dashify@2.0.0 | 12345 | 100 | pass | 1 of 1 | 0 | 0 | none | none (`stoppedAt: null`) |
| ordinal@1.0.3 | 12345 | 100 | pass | 2 of 2 | 0 | 0 | none | none (`stoppedAt: null`) |

Per-function detail from the reports:

| Package | Function | CJS entry point (cases / mismatches / timeouts) | ESM entry point (cases / mismatches / timeouts) |
|---|---|---|---|
| left-pad | `default` | 100 / 0 / 0 | 100 / 0 / 0 |
| dashify | `default` | 100 / 0 / 0 | 100 / 0 / 0 |
| ordinal | `indicator` | 100 / 0 / 0 | 100 / 0 / 0 |
| ordinal | `default` | 100 / 0 / 0 | 100 / 0 / 0 |

Every step (analyze, test, patch, prove) reported `succeeded`. No report had warnings, and `excludedFunctions` was empty in all three reports. Every report carried the disclaimer "Random testing is evidence of equivalence, not formal proof."

## Limitations observed in these runs

These limits come from the generated `behavior-spec.json` files and the package sources. They do not change the verdicts, but they reduce how much each `pass` shows.

- **dashify** and **ordinal** have no type declarations, so every parameter was typed `unknown` and sampled from `fc.jsonValue()`. Many of those inputs are not strings or numbers. For `ordinal`, any non-number input throws `TypeError`, so a large share of its cases compare thrown errors (name and message) rather than normal return values.
- **ordinal.indicator** is defined in a separate file (`indicator.js`). The Analyzer recorded it with zero parameters, so every case called it with no arguments. Those 100 cases repeat a single call, which is weak evidence for that function.
- **left-pad** had declared types, but the original benchmark pass was weak. The old generators sampled `number` lengths from the full double range, so no case built real padding, and the mutation check (task 13.1) missed a padding-side mutation. After the generators were tuned (task 13.2), the rerun catches that mutation (30 mismatches, first mismatch from input `[50, 47, "?_Z?"]`). See [mutation-check.md](mutation-check.md).
