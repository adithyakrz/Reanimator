# Mutation check: does the Prover catch a broken patch?

Run date: 2026-11-26. Reanimator 0.1.0, built with `npm run build` from this repository.

> **Random testing is evidence, not formal proof.** The Prover compares the original and a modified copy on the same seeded random inputs. A detected mutation shows the Prover can catch that kind of change on those inputs. It does not show that every change would be caught, and a `pass` does not prove two versions are equivalent.

The [benchmark](benchmark.md) showed that all three packages pass, which only shows the pipeline runs end to end. This check takes each benchmark package's patched copy, makes one small deliberate behavior change, and runs the Prover on the original versus the mutated copy. Each mutation should produce verdict `fail` with at least one mismatch.

## How the runs were done

Setup matches the benchmark: Docker 29.9.3, image `node:20-slim`, one disposable container per run, repository mounted read-only, unprivileged `node` user, all capabilities dropped, no secrets or Docker socket mounted. Package code never ran on the host.

1. **Produce the original and patched copies.** For each package, the normal pipeline ran with the benchmark command (`resurrect <name>@<version> --seed 12345 --out /out/<name> --json`, installs always use `--ignore-scripts`). All three again reported `pass`, matching the benchmark.
2. **Mutate a copy.** The job's `patched/` directory was copied to `mutated/`, and one line in the copy was changed as a plain text edit. The original and patched copies were left untouched.
3. **Prove original vs mutated.** The CLI has no command that proves against an arbitrary copy, so a temporary driver script (outside the product code, deleted afterwards) called the built Prover, Sandbox and report builder from `dist/`. It read the job's `behavior-spec.json` and used seed `12345` with 100 runs per function. The driver process never loaded package code; the Sandbox ran it in child processes inside the container:

```
docker run --rm --read-only --tmpfs /tmp --user node -e HOME=/tmp \
  --cap-drop ALL --security-opt no-new-privileges \
  -v <repo>:/app:ro -v <repo>/.tmp-mutation:/out -w /tmp \
  node:20-slim node /out/prove-mutated.mjs /out/<name>/<name>-<version> /out/<name>/<name>-<version>/mutated
```

No product code was changed. The mutated copies, the driver and all job directories were deleted after the results below were recorded.

The driver is now committed as [`scripts/mutation-check.mjs`](../scripts/mutation-check.mjs) (task 13.2). Its arguments are the job directory and the mutated copy, and it always uses seed `12345` and 100 runs. The task 13.2 reruns used the same container flags, plus `-e npm_config_cache=/tmp/npmcache` as in the benchmark, and ran the committed script:

```
docker run --rm --read-only --tmpfs /tmp --user node -e HOME=/tmp -e npm_config_cache=/tmp/npmcache \
  --cap-drop ALL --security-opt no-new-privileges \
  -v <repo>:/app:ro -v <repo>/.tmp-mutation:/out -w /tmp \
  node:20-slim node /app/scripts/mutation-check.mjs /out/<name>/<name>-<version> /out/<name>/<name>-<version>/mutated-<id>
```

## Results (task 13.1, original generators)

| Package | Mutation | Seed | Runs | Verdict | Functions compared | Mismatches (CJS + ESM) | Timeouts | Detected |
|---|---|---|---|---|---|---|---|---|
| left-pad@1.3.0 | `index.js`: `return pad + str;` changed to `return str + pad;` (pads on the right instead of the left) | 12345 | 100 | **pass** | 1 of 1 | 0 | 0 | **no** |
| dashify@2.0.0 | `index.js`: removed the final `.toLowerCase()` call | 12345 | 100 | fail | 1 of 1 | 10 (5 + 5) | 0 | yes |
| ordinal@1.0.3 | `indicator.js`: final `return 'th'` changed to `return 'TH'` | 12345 | 100 | fail | 2 of 2 | 214 (see below) | 0 | yes |

No function was excluded as flaky and no report had warnings in any run.

### left-pad@1.3.0: mutation not detected

Verdict `pass`, 0 mismatches on either entry point. This is a real gap in what 100 seeded cases exercised, not a problem with the comparison.

The mutated line only runs when padding is needed and the space cache does not apply. Classifying the 100 sampled inputs (by evaluating the generator and the branch conditions, not by running left-pad):

- 69 cases need no padding (`len - str.length <= 0`), so both versions return `str` unchanged.
- 0 cases hit the space cache (`ch` was never `' '` or falsy with a short pad).
- 31 cases reach the padding loop. The loop uses `len & 1` and `len >>= 1`, which convert `len` to a 32-bit integer. `len` is drawn from the full double range, so 30 of those values convert to `0`: the pad stays empty and `pad + str` equals `str + pad`.
- The remaining case (index 66, input `["$#", 9.201127252350842e+22, 4.007372368573789e-21]`) converts to a length of 318,767,104. The report shows no mismatch and no timeout for it, so both versions produced the same outcome. Since a non-empty pad would make the two return values differ, both must have thrown the same error before returning. Most likely this is V8's string length limit while doubling the 21-character `ch`; that cause is inferred, not observed directly.

So no sampled case ever built a non-empty pad. The declared type for `len` is `number`, and the generator samples arbitrary doubles. Almost none of those doubles are small positive integers, which is the range where left-pad does its real work. A change confined to the padding path is invisible to this run.

### dashify@2.0.0: detected

10 mismatches: 5 on the CJS entry point and 5 on the ESM entry point. Most inputs come from `fc.jsonValue()` and are not strings. dashify throws the same `TypeError` for those in both versions, so only string inputs containing uppercase letters could reveal the change.

First mismatch (CJS, case 13):

- Input: `["T<,", {"K59": false}]`
- Original output: returns `"t"`
- Mutated output: returns `"T"`

### ordinal@1.0.3: detected

The mutation sits in `indicator.js`, which both exported functions use, so both properties failed.

| Function | Result | CJS mismatches | ESM mismatches |
|---|---|---|---|
| `indicator` | fail | 100 of 100 | 100 of 100 |
| `default` | fail | 7 of 100 | 7 of 100 |

First mismatch for `indicator` (CJS, case 0):

- Input: `[]` (the Analyzer recorded zero parameters, so every case calls it with no arguments)
- Original output: returns `"th"`
- Mutated output: returns `"TH"`

First mismatch for `default` (CJS, case 0):

- Input: `[-9.917640075518633e+234]`
- Original output: returns `"-9.917640075518633e+234th"`
- Mutated output: returns `"-9.917640075518633e+234TH"`

For `default`, only number inputs reach `indicator`. Every other input throws the same `TypeError` in both versions, which is why only 7 of 100 cases differed. The 100 `indicator` mismatches all repeat the same no-argument call, as noted in the benchmark limitations.

## What this shows

- The Prover reported `fail` with concrete mismatch records for 2 of 3 mutations (dashify, ordinal), on both the CJS and ESM entry points. A behavior change that reaches the sampled inputs does show up in the report.
- The left-pad mutation was missed. With seed 12345 and 100 runs, the generated `number` lengths never produced padding, so a `pass` for left-pad says nothing about the padding loop. This also weakens the benchmark's description of left-pad as the strongest result: its declared types are correct, but the generated values for `len` rarely fall inside the domain where the function pads.
- Detection depends on whether random inputs reach the changed code. Generators that sample from the full `number` range or from `fc.jsonValue()` spend most cases on paths that throw or return early.

## After generator fix (task 13.2)

Run date: 2026-11-26, Reanimator 0.1.0 rebuilt with `npm run build`. Only the Test_Generator's input generators changed (`src/testgen/arbitraries.ts`). The Prover, Sandbox, CLI and verdict logic are unchanged.

- `number` now draws from small integers (-5..50), the boundary values 0, -1, 1, NaN and Infinity, and the previous full-range `fc.double()`.
- `string` now draws from the previous `fc.string()` and from short strings (up to 12 characters) of mixed-case letters, digits, spaces and punctuation.
- `unknown` now draws from numbers, the new strings, and `fc.jsonValue()`. The numbers for `unknown` leave out NaN, Infinity and -0, because Requirement 4.3 requires JSON-compatible values for `unknown`.

Each step was repeated from scratch in Docker: the normal pipeline for all three packages, a fresh copy of `patched/` per mutation, the same one-line text edit, then the committed driver with seed `12345` and 100 runs.

| Package | Mutation | Seed | Runs | Verdict | Functions compared | Mismatches (CJS + ESM) | Timeouts | Detected |
|---|---|---|---|---|---|---|---|---|
| left-pad@1.3.0 | `index.js`: `return pad + str;` changed to `return str + pad;` | 12345 | 100 | fail | 1 of 1 | 30 (15 + 15) | 0 | **yes** |
| dashify@2.0.0 | `index.js`: removed the final `.toLowerCase()` call | 12345 | 100 | fail | 1 of 1 | 42 (21 + 21) | 0 | yes |
| ordinal@1.0.3 | `indicator.js`: final `return 'th'` changed to `return 'TH'` | 12345 | 100 | fail | 2 of 2 | 224 (`indicator` 100 + 100, `default` 12 + 12) | 0 | yes |

**left-pad is now detected.** First mismatch (CJS, case 2): input `[50, 47, "?_Z?"]`. The original returns 45 copies of `"?_Z?"` followed by `"50"`, and the mutated copy returns `"50"` followed by the same 45 copies. The small-integer branch of the `number` generator supplied the length 47.

Other first mismatches: dashify, CJS case 1, input `"_Y2q-;"` (the second argument was a JSON array), original `"_y2q"`, mutated `"_Y2q"`. ordinal `default`, CJS case 6, input `[49]`, original `"49th"`, mutated `"49TH"`. `indicator` still receives no arguments (see below), so its 100 mismatches are one repeated call.

No function was excluded as flaky and no report had warnings.

### Unmodified packages

The pipeline runs that produced the original and patched copies are also the benchmark rerun with the new generators. All three still pass with the same counts as in the [benchmark](benchmark.md): left-pad and dashify 1 of 1 functions compared, ordinal 2 of 2. Every entry point ran 100 cases with 0 mismatches and 0 timeouts. Exit code was 0, `stoppedAt` was null, and there were no excluded functions and no warnings. The benchmark tables needed no changes.

### Extra mutations (two more per package)

| Package | Mutation | Verdict | Mismatches (CJS + ESM) | Detected |
|---|---|---|---|---|
| left-pad@1.3.0 | `return cache[len] + str;` changed to `return cache[len - 1] + str;` (space cache one short) | pass | 0 | no |
| left-pad@1.3.0 | `if (!ch && ch !== 0) ch = ' ';` changed to `if (!ch) ch = ' ';` (`0` pads with spaces) | pass | 0 | no |
| dashify@2.0.0 | `.replace(/^-+\|-+$/g, '')` changed to `.replace(/^-+/g, '')` (trailing dashes kept) | fail | 24 (12 + 12) | yes |
| dashify@2.0.0 | `options && options.condense ? '-' : m` changed to `'-'` (always condense) | fail | 10 (5 + 5) | yes |
| ordinal@1.0.3 | `if (dec === 1) return 'st'` changed to `return 'ST'` | fail | 34 (`default` 17 + 17) | yes |
| ordinal@1.0.3 | `i = Math.abs(i)` changed to `i = i` (negative numbers) | fail | 18 (`default` 9 + 9) | yes |

Across all nine mutations after the generator fix, **7 of 9 were detected**: the three original mutations plus 4 of the 6 extra ones. Seed `12345`, 100 runs, 0 timeouts in every run.

Why the two left-pad extras were missed, found by sampling the generator for left-pad's `behavior-spec.json` and evaluating the branch conditions with plain arithmetic, without running left-pad:

- **Space cache (`cache[len - 1]`).** The cache path needs a falsy or `' '` fill character and a needed pad length from 1 to 9. In the 100 cases, 7 had a falsy fill character (`""` or `NaN`), but none of those needed padding (`len - str.length` was negative or NaN). No case had `ch === ' '`. So no case reached the cache line.
- **`ch === 0`.** 8 cases had `ch === 0`, and only one needed padding. Its `len` was `Infinity`, which the loop's 32-bit operations turn into a pad length of 0, so both versions returned `str` unchanged.

Both misses come from combinations of parameters, such as a short positive pad length paired with a space or zero fill character, that independent per-parameter sampling rarely produces in 100 cases.

### What changed

- The padding-side mutation that task 13.1 missed is now detected, so the left-pad `pass` in the benchmark now covers left-pad's main padding loop on small lengths. It still does not cover the space-cache path or the zero fill character, as the two missed extra mutations show.
- Detection still depends on whether the sampled inputs reach the changed code. Random testing is evidence, not formal proof.
- `ordinal.indicator` is still called with no arguments, because the Analyzer records zero parameters for it. Its mutations are visible only through `default`. Using the runtime `fn.length` when the static parse finds no parameters would fix this, but that is an Analyzer change and outside the scope of task 13.2.

## How the mutations and generators relate

The generators were tuned after the task 13.1 miss. The three original mutations (left-pad, dashify, ordinal) drove the fix. The six extra mutations were added after the fix, so they did not shape it. Score after the fix: **7 of 9 detected**.

## Known limitations

These come from the task 13.2 rerun. The causes are inferred from analysis of the generated inputs and the branch conditions, not observed by running left-pad.

- **left-pad space-cache line (`cache[len - 1]`) is not covered.** Reaching it needs a blank fill character together with a pad length of 1 to 9. No sampled case had both.
- **left-pad `ch === 0` mutation is not covered.** The only sampled case with `ch === 0` that needed padding had length `Infinity`, which the loop turns into a pad length of 0, so both versions returned the string unchanged.
- **The `unknown` and untyped generators leave out NaN, Infinity and -0 on purpose.** Requirement 4.3 and Property 2 require JSON-compatible values there. Plain `number` parameters do get NaN and Infinity.
- **`ordinal.indicator` is still called with no arguments.** Using the runtime `fn.length` when the static parse finds zero parameters is a suggested Analyzer change. It has not been done.