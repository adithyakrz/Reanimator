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

## Results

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
