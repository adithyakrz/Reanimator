# Reanimator

Reanimator adds an ES module entry point to abandoned CommonJS-only npm packages and compares the patched package with the original on seeded random inputs.Developed as part of Kiroween'26
<img src="docs/images/landing.webp" alt="Reanimator landing page with the title, a short description, and buttons to resurrect a package or scan a manifest" width="900">

## Try it out

You need Node 20 or newer, npm, git and an internet connection (packages are downloaded from `registry.npmjs.org`). The commands are the same on Windows, macOS and Linux.

### 1. Install and build

```
git clone https://github.com/adithyakrz/Reanimator.git
cd Reanimator
npm install
npm run build
```

`npm run build` compiles to `dist/` and copies the Dashboard assets.

### 2. Open the Dashboard

```
node dist/cli/main.js serve
```

It prints `Dashboard listening on http://127.0.0.1:7777`. Open that address in a browser. If port 7777 is taken, add `--port 0` and use the address it prints.

1. Click **Resurrect a package**.
2. Click the **is-odd** example (or type `is-odd@3.0.1`), optionally enter a seed such as `42`, and click **Resurrect**.
3. Watch Analyze, Test, Patch and Prove run. The run ends on the report page with a **PASS** verdict and a download button for the patched package.

To see the scanner, go back to the landing page, click **Scan a manifest** and upload `demo/package.json` from this repository.

Stop the server with Ctrl+C.

### 3. Or use the command line

```
node dist/cli/main.js resurrect is-odd@3.0.1 --seed 42 --out ./out
node dist/cli/main.js scan demo/package.json
```

The first command prints `Verdict: pass` and writes the reports and the patched `.tgz` to `out/is-odd-3.0.1/`. The second flags the deprecated dependencies in the demo manifest. [Usage](#usage) lists all commands and flags.

### 4. Run the tests (optional)

```
npm test
```

Other packages to try: `left-pad`, `mkdirp`, and `uuid@9.0.1`, which stops with **NO PATCH NEEDED** because it already supports both `require` and `import`. Reanimator runs package code with your user's permissions, so try unfamiliar packages only in a container or VM (see [Security](#security)).

## What it does

A package goes through four stages:

1. **Analyze**: install the package from npm and list the functions it exports.
2. **Test**: generate seeded property tests and input generators for those functions.
3. **Patch**: write the patched copy (see [Output](#output)).
4. **Prove**: call each function in the original and the patched copy with identical seeded inputs, through `require` and through `import`, and compare the results.

Reanimator also has a scanner that reads a `package.json` or `package-lock.json` and flags deprecated or stale dependencies.

```mermaid
flowchart TD
    A[Analyze] -->|"package not found / no testable exports"| S[Stopped report]
    A --> T[Test]
    T -->|generated tests do not compile| S
    T --> P[Patch]
    P -->|"already dual / ESM-only / missing exports"| S
    P --> V[Prove]
    V --> R[Equivalence report: pass, fail or inconclusive]
    S --> R2[Report with verdict fail and the stop reason]
```

A stopped job still writes `equivalence-report.json` and `.md`. Its verdict is `fail`. The Dashboard shows a job that stopped because the package already provides both entry points, or is ESM-only, as **NO PATCH NEEDED** instead of FAIL, in a neutral style on the progress and report pages and in the ledger; the report files keep `fail`.

## Screenshots

The Dashboard, captured from real runs.

| | |
|---|---|
| <img src="docs/images/run-active.webp" alt="Progress view for request 2.88.2 with Analyze, Test and Patch done and Prove running" width="440"><br>A live run: three stages done, Prove running. | <img src="docs/images/report-pass.webp" alt="Report for is-odd 3.0.1 with a PASS stamp, the revived package download buttons and the install command" width="440"><br>Report with verdict PASS (is-odd 3.0.1). |
| <img src="docs/images/report-stopped.webp" alt="Report for uuid 9.0.1 with a neutral NO PATCH NEEDED stamp because the package already supports both require and import" width="440"><br>A stopped job that needs no patch (uuid 9.0.1 is already dual). | <img src="docs/images/ledger.webp" alt="The ledger page listing earlier runs" width="440"><br>The ledger of earlier runs. |

<img src="docs/images/report-mobile.webp" alt="The PASS report at 390 pixels wide" width="195">

## Usage

```
node dist/cli/main.js scan <manifest> [--threshold <days>] [--json]
node dist/cli/main.js resurrect <package[@version]> [--seed <n>] [--runs <n>] [--out <dir>] [--json]
node dist/cli/main.js serve [--port <n>]
```

| Flag | Meaning |
|---|---|
| `--threshold <days>` | Staleness threshold for `scan`. Default 730. |
| `--seed <n>` | Integer seed for `resurrect`. Without it a random seed is chosen and recorded in the report. |
| `--runs <n>` | Cases per property. Default 100. |
| `--out <dir>` | Output directory. Default `reanimator-out` in the current directory. |
| `--json` | Print the scan result or the equivalence report as one JSON document on stdout. |
| `--port <n>` | Port for `serve`. Default 7777. `0` picks a free port. |

Only npm packages are accepted. `git:`, `github:`, `file:`, `http(s):` and similar sources are rejected.

Scan a manifest. It reads `dependencies`, `devDependencies` and `optionalDependencies` of a `package.json`, or the entries of a `package-lock.json`, and queries `registry.npmjs.org`. A dependency is flagged as `deprecated` if its resolved version carries a deprecation message, and as `stale` if the newest publish date of any version is older than the threshold. If the registry lookup fails or the version cannot be resolved, the entry is `unknown`.

```
$ node dist/cli/main.js scan demo/package.json
Manifest: demo/package.json
Staleness threshold: 730 days
Dependencies scanned: 4
Flagged: 3
  request@2.88.2: deprecated (deprecated, stale), last published 2020-02-11T16:35:36.122Z
  left-pad@1.3.0: deprecated (deprecated, stale), last published 2018-04-09T01:10:45.796Z
  node-uuid@1.4.8: deprecated (deprecated, stale), last published 2017-03-22T00:30:38.543Z
  semver@7.6.0: ok, last published 2026-11-02T19:47:44.122Z
```

Resurrect a package. Progress lines and the Sandbox warning go to stderr; the summary goes to stdout.

```
$ node dist/cli/main.js resurrect is-odd@3.0.1 --seed 42 --out ./out
Package: is-odd@3.0.1
Verdict: pass
Functions compared: 1 of 1
Seed: 42 (user)
Cases per property: 100
Reports written to: <cwd>/out/is-odd-3.0.1
Patched package: <cwd>/out/is-odd-3.0.1/is-odd-3.0.1-reanimated.tgz
Install it with: npm install <cwd>/out/is-odd-3.0.1/is-odd-3.0.1-reanimated.tgz
Random testing is evidence of equivalence, not formal proof.
```

Start the Dashboard:

```
node dist/cli/main.js serve
```

Exit codes:

| Code | Meaning |
|---|---|
| 0 | `resurrect`: verdict `pass`. `scan`: nothing flagged. `serve` and `--help` also return 0. |
| 1 | `resurrect`: verdict `fail` or `inconclusive`. `scan`: at least one dependency flagged. |
| 2 | Usage error, or a manifest file name other than `package.json` or `package-lock.json`. |
| 3 | Internal error, including an unreadable or invalid manifest. |

## Dashboard

`serve` listens on `127.0.0.1` only. It runs one resurrection at a time and answers a second start request with 409. Navigation uses hash routes:

| Route | Shows |
|---|---|
| `#/` | Landing page. |
| `#/resurrect` | Package form and the ledger of earlier runs. |
| `#/scan` | Upload a `package.json` or `package-lock.json` and scan it. |
| `#/progress/<id>` | Live stage status and log of a running job, fed by server-sent events. |
| `#/report/<id>` | The equivalence report with the downloads described below. |

## Output

Each run writes `<out>/<name>-<version>/` (a scoped name `@scope/pkg` becomes `@scope__pkg`):

| Path | Contents |
|---|---|
| `original/` | npm install tree of the original version. Its `package.json` is a staging manifest; the package itself is `original/node_modules/<name>/`. |
| `patched/` | Copy of that install tree with the patch applied. The package root is `patched/node_modules/<name>/`. |
| `behavior-spec.json`, `tests/` | Analyzed exports and the generated property tests. |
| `patch-summary.json` | Files added, modified and removed, relative to `patched/`. |
| `<name>-<version>-reanimated.tgz` | The patched package root packed with `npm pack`. Install it with `npm install ./<file>.tgz`. |
| `patch.diff` | Unified diff of the package root, original vs patched. |
| `equivalence-report.json`, `.md` | The equivalence report. |

The tarball and `patch.diff` exist only when Patch succeeded. If packing fails, the run continues and the log says why.

The patch changes two things in the package root and nothing else:

- Adds `esm/index.mjs`. It loads the original entry with `createRequire`, re-exports each named export found in the original, and exports the whole module object as `default`.
- Rewrites `package.json`: sets `module`, and sets `exports` to `"."` (with `types` first if the package declares `types` or `typings`, then `import` and `require`), plus `./package.json` and `./*`. If the package has a `files` allow-list, `esm/index.mjs` is appended so `npm pack` includes it.

A patched package with a FAIL verdict is not verified equivalent to the original. Read the report before installing it.

With `serve`, a job's files are available at these endpoints (`:id` is the job id):

| Endpoint | Returns |
|---|---|
| `GET /api/jobs/:id` | Snapshot of the job. |
| `GET /api/jobs/:id/events` | Server-sent event stream. |
| `GET /api/jobs/:id/report.json`, `report.md` | The equivalence report. |
| `GET /api/jobs/:id/behavior-spec` | Function names, parameter counts and module format. |
| `GET /api/jobs/:id/package.tgz`, `patch.diff` | The patched package and the diff. |

The server also exposes `GET /api/health`, `GET` and `POST /api/jobs`, and `POST /api/scan`.

## How equivalence is checked

- Inputs are generated from the seed, so the same seed gives the same inputs. Original and patched receive identical inputs.
- The patched package is called through `require` (CJS) and through `import` (ESM). Both must match the original.
- Functions are called with the CJS exports object as `this` on every side. Through `import`, that object is the ESM wrapper's `default` export.
- Constructors are called with `new`. Analyze decides this once per function from the original: a `class`, a function whose `prototype` has its own methods, or a function with a `prototype` whose name starts with an uppercase letter. The decision is stored in `behavior-spec.json` and used for the original and both patched entries.
- An object made by `new` is compared by its constructor name and its own enumerable properties, not by identity.
- Return values are compared with deep strict equality. Thrown errors are compared by name and message.
- A call's thrown error is one raised while it runs or in its microtasks: a synchronous throw, a rejected promise the call returns, or a throw from a `queueMicrotask` callback. After each call the runner drains microtasks but does not wait for the event loop. Errors from timers, I/O callbacks, `setImmediate` and `process.nextTick`, and unhandled rejections, are ignored and do not end the batch.
- Each call has a 5 s timeout. A batch of calls has a 30 s overall limit. A timeout on either side counts as a timeout case, not a mismatch.
- The original is run twice per function on the same inputs. If the two runs differ, the function is excluded as flaky and listed in the report.

| Verdict | Rule |
|---|---|
| `fail` | The job stopped, or any function has a mismatch or timeout case in the CJS or ESM entry. |
| `inconclusive` | No stop and no mismatch, but no function was compared. |
| `pass` | No stop, no mismatch, no timeout, and at least one function compared. |

Limits:

- Random testing is evidence, not formal proof. A `pass` means no difference showed up on the sampled inputs.
- Only CommonJS-only packages are patched. Packages that already provide `import` and `require`, and ESM-only packages, stop the job.
- The uppercase-name rule can treat a capitalised factory function as a constructor. The same choice is applied to the original and the patched runs, so the comparison stays fair; the report lists the functions called with `new`.
- Constructors can open sockets or start timers. The Sandbox does not contain them; the child process is ended after its batch of calls.
- The ESM wrapper copies each named export from the object returned by `require` once, at load time. An export reassigned on `module.exports` after load is not seen through the named import. The `default` import is the exports object itself, so it does see the change.
- Packages that need a compiled native addon cannot be tested. `opencv@7.0.0` shows this: its stored report stops at Analyze with stop code `native-addon`, the reason "The package contains native code (a compiled Node.js addon) and can't be analyzed." and the detail `Cannot find module '../build/Release/opencv.node'`.

Two write-ups are in `docs/`: [benchmark.md](docs/benchmark.md) records resurrection runs of three real packages inside Docker, and [mutation-check.md](docs/mutation-check.md) checks that the Prover reports a `fail` when a patched copy is deliberately altered.

## Security

The Sandbox is not a security boundary. Run Reanimator on untrusted packages only inside a disposable environment such as a container or a virtual machine.

What it does: npm runs with `--ignore-scripts`, so install scripts do not run. `npm install` has a 120 s limit (`INSTALL_TIMEOUT_MS` in `src/package/package-source.ts`, configurable through `createPackageSource(sandbox, { installTimeoutMs })`); if it runs out, the job ends with "npm install timed out after 120 s". Package code runs in a child process, in a throwaway working directory under the system temp folder, with the timeouts above and a 1 MiB output cap. Package code can still read and write your files, use the network and read your credentials. It runs with your user's permissions.

## Development

```
npm test           # fast tests (Vitest and fast-check)
npm run test:slow  # *.slow.test.ts, which start real child processes; 120 s timeout
npm run build
```

Layout of `src/`:

| Folder | Purpose |
|---|---|
| `cli/` | Argument parsing, exit codes, command output. |
| `server/` | Dashboard HTTP server, job runner, event stream, static files. |
| `web/` | Dashboard front end (TypeScript, CSS, SVG drawing code, fonts, images). |
| `pipeline/` | Sequences the four stages and builds the stopped report. |
| `package/` | Downloads a package from npm into a job folder. |
| `analyzer/` | Finds exported functions and writes the behavior spec. |
| `testgen/` | Generates property tests and input generators. |
| `patcher/` | ESM wrapper, `package.json` rewrite, tarball and diff. |
| `prover/` | Runs and compares original and patched calls. |
| `report/` | Report types, verdict rules, JSON and Markdown output. |
| `sandbox/` | Runs package code and npm in child processes. |
| `scanner/` | Manifest parsing and registry lookups for `scan`. |
| `wire/` | Encodes values for transfer between processes. |
