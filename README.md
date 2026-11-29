# Reanimator

Revives abandoned npm packages. A chosen package goes through Analyze, Test, Patch, Prove.

## Warning

The Sandbox is not a security boundary. Run Reanimator on untrusted packages only inside a disposable environment such as a container or a virtual machine.

## Usage

```
npm run build
node dist/cli/main.js resurrect <name>[@version] [--seed N] [--runs N] [--out DIR] [--json]
node dist/cli/main.js serve [--port N]
```

The `reanimator` bin points at `dist/cli/main.js`.

## Output

Each run writes `<out>/<name>-<version>/` (default `reanimator-out/`):

| Path | Contents |
|---|---|
| `original/` | npm install tree of the original version. Its `package.json` is a staging manifest; the package itself is `original/node_modules/<name>/`. |
| `patched/` | Copy of that install tree with the patch applied. The real package root is `patched/node_modules/<name>/`. |
| `behavior-spec.json`, `tests/` | Analyzed exports and the generated property tests. |
| `patch-summary.json` | Files added, modified and removed, relative to `patched/`. |
| `<name>-<version>-reanimated.tgz` | The patched package root packed with `npm pack` (scoped `@scope/pkg` becomes `scope-pkg-<version>-reanimated.tgz`). Install it with `npm install ./<file>.tgz`. |
| `patch.diff` | Unified diff of the package root, original vs patched. |
| `equivalence-report.json`, `.md` | The equivalence report. |

The tarball and `patch.diff` exist only when Patch succeeded. Runs that stop earlier, packages that are already dual (CommonJS and ESM) and ESM-only packages produce neither. If packing fails, the run continues and the log says why. `npm pack` runs through the Sandbox with `--ignore-scripts`.

The patch adds `esm/index.mjs` and an `exports` map in `package.json` (with a `types` condition first when the package declares `types` or `typings`). No source file is changed.

A patched package with a FAIL verdict is **not verified equivalent** to the original. Check the report before you install it.

The Dashboard (`serve`) offers the same files at `GET /api/jobs/:id/package.tgz` and `GET /api/jobs/:id/patch.diff`, and on the report page under "Revived package".

## Equivalence evidence

The Prover compares the original and patched versions on identical seeded random inputs. Random testing is evidence, not formal proof.
