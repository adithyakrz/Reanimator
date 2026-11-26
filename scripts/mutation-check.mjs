#!/usr/bin/env node
/**
 * Mutation check driver (tasks 13.1 and 13.2). Proves a job's original package against a mutated copy
 * of its patched package, using the built Prover, Sandbox and report builder from dist/.
 *
 * Usage: node scripts/mutation-check.mjs <jobDir> <mutatedDir>
 *   <jobDir>      job output directory from `reanimator resurrect` (contains behavior-spec.json and original/)
 *   <mutatedDir>  a copy of <jobDir>/patched with one deliberate change (same layout: node_modules/<name>)
 * Always uses seed 12345 and 100 runs per function. Prints the equivalence report as JSON on stdout.
 *
 * This process never loads package code; the Sandbox runs it in child processes. The Sandbox is not a
 * security boundary, so run this only inside a disposable container, for example:
 *
 *   docker run --rm --read-only --tmpfs /tmp --user node -e HOME=/tmp \
 *     --cap-drop ALL --security-opt no-new-privileges \
 *     -v <repo>:/app:ro -v <repo>/.tmp-mutation:/out -w /tmp \
 *     node:20-slim node /app/scripts/mutation-check.mjs /out/<name>/<name>-<version> /out/<name>/<name>-<version>/mutated
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SEED = 12345;
const RUNS = 100;

const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "dist");
const load = (rel) => import(pathToFileURL(path.join(dist, rel)).href);

const [jobArg, mutatedArg] = process.argv.slice(2);
if (!jobArg || !mutatedArg) {
  process.stderr.write("Usage: node scripts/mutation-check.mjs <jobDir> <mutatedDir>\n");
  process.exit(2);
}

const { parseBehaviorSpec, BEHAVIOR_SPEC_FILENAME } = await load("analyzer/behavior-spec.js");
const { packageDirFor } = await load("package/package-source.js");
const { createProver } = await load("prover/prover.js");
const { createSandbox } = await load("sandbox/sandbox.js");
const { buildReport, toJson } = await load("report/report.js");

const jobDir = path.resolve(jobArg);
const mutatedRoot = path.resolve(mutatedArg);
const spec = parseBehaviorSpec(await readFile(path.join(jobDir, BEHAVIOR_SPEC_FILENAME), "utf8"));
const { name, version } = spec.package;
const originalRoot = path.join(jobDir, "original");
const original = { name, version, installRoot: originalRoot, packageDir: packageDirFor(originalRoot, name) };
const mutated = { name, version, installRoot: mutatedRoot, packageDir: packageDirFor(mutatedRoot, name) };

const result = await createProver().prove(
  { spec, original, patched: mutated, options: { seed: SEED, runs: RUNS } },
  createSandbox(),
  (e) => process.stderr.write(`${e.type} ${e.functionName}${"result" in e ? ` ${e.result}` : ""}\n`),
);

const report = buildReport({
  package: { name, version },
  generatedAt: new Date().toISOString(),
  seed: SEED,
  seedSource: "user",
  casesPerProperty: RUNS,
  functionsTotal: spec.functions.length,
  functionsCompared: result.properties.length,
  properties: result.properties,
  excludedFunctions: result.excludedFunctions,
});
process.stdout.write(toJson(report) + "\n");
