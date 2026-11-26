/**
 * Architecture test: the CLI and the server are thin front ends over the same library code.
 * Validates: Requirements 13.4, 13.5.
 *
 * Rules checked over the source text of src/cli and src/server (imports found by regex):
 *  1. Every import of `runResurrection` resolves to the same module, inside src/pipeline.
 *  2. Every import of `scan` resolves to the same module, inside src/scanner.
 *  3. No file imports a step module (analyzer, testgen, patcher, prover, sandbox, package, report)
 *     at runtime.
 *
 * Allowances (documented on purpose):
 *  - Entry-point wiring files (src/cli/main.ts, src/server/main.ts, src/server/index.ts) may import
 *    step modules, but only to construct PipelineDeps. They are exempt from rule 3.
 *  - `import type` / `export type` statements (and inline `type` specifiers when every specifier is
 *    type-only) are erased at compile time, so they create no runtime coupling and are allowed.
 *  - Report serialization (`toJson`, `toMarkdown`) may be imported from src/report: front ends must
 *    print the report the pipeline returns. Report *building* (buildReport, buildStoppedReport, ...)
 *    stays forbidden, as does any other runtime name from src/report.
 *  - Missing directories (src/server, src/scanner not built yet) pass vacuously.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SRC = path.resolve(__dirname, "..", "..", "src");
const FRONT_ENDS = ["cli", "server"] as const;
const STEP_MODULES = ["analyzer", "testgen", "patcher", "prover", "sandbox", "package", "report"];
const WIRING_ENTRIES = new Set(["cli/main.ts", "server/main.ts", "server/index.ts"]);
const REPORT_SERIALIZERS = new Set(["toJson", "toMarkdown"]);

/** True when the import only pulls report serializers (no building) from src/report. */
const isReportSerializationOnly = (r: ImportRef): boolean =>
  r.resolved !== null && topDir(r.resolved) === "report" && r.names.length > 0 && r.names.every((n) => REPORT_SERIALIZERS.has(n));

interface ImportRef {
  file: string; // posix path relative to src
  specifier: string;
  names: string[]; // imported names (original names, before `as`)
  typeOnly: boolean;
  resolved: string | null; // posix path relative to src, without extension; null for non-relative
}

function listTsFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...listTsFiles(full));
    else if (/\.ts$/.test(entry) && !/\.d\.ts$/.test(entry)) out.push(full);
  }
  return out;
}

function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

export function parseImports(file: string, source: string): ImportRef[] {
  const text = stripComments(source);
  const refs: ImportRef[] = [];
  const dir = path.posix.dirname(file);
  const resolve = (spec: string): string | null =>
    spec.startsWith(".") ? path.posix.normalize(path.posix.join(dir, spec)).replace(/\.(js|ts|cjs|mjs)$/, "") : null;

  const statement = /\b(import|export)\s+(type\s+)?([^;'"`]*?)\s*from\s*["']([^"']+)["']/g;
  for (const m of text.matchAll(statement)) {
    const clause = m[3] ?? "";
    const braces = /\{([^}]*)\}/.exec(clause);
    const specifiers = braces ? braces[1]!.split(",").map((s) => s.trim()).filter(Boolean) : [];
    const names = specifiers.map((s) => s.replace(/^type\s+/, "").split(/\s+as\s+/)[0]!.trim());
    const allInlineType = specifiers.length > 0 && specifiers.every((s) => /^type\s/.test(s)) && clause.replace(/\{[^}]*\}/, "").replace(/[\s,*]/g, "") === "";
    refs.push({
      file,
      specifier: m[4]!,
      names,
      typeOnly: Boolean(m[2]) || allInlineType,
      resolved: resolve(m[4]!),
    });
  }
  const bare = /\bimport\s*["']([^"']+)["']|\bimport\s*\(\s*["']([^"']+)["']\s*\)|\brequire\s*\(\s*["']([^"']+)["']\s*\)/g;
  for (const m of text.matchAll(bare)) {
    const spec = (m[1] ?? m[2] ?? m[3])!;
    refs.push({ file, specifier: spec, names: [], typeOnly: false, resolved: resolve(spec) });
  }
  return refs;
}

function frontEndImports(): ImportRef[] {
  const refs: ImportRef[] = [];
  for (const sub of FRONT_ENDS) {
    for (const full of listTsFiles(path.join(SRC, sub))) {
      const rel = path.relative(SRC, full).split(path.sep).join("/");
      refs.push(...parseImports(rel, readFileSync(full, "utf8")));
    }
  }
  return refs;
}

const topDir = (resolved: string): string => resolved.split("/")[0]!;

describe("architecture: cli and server share one implementation (13.4, 13.5)", () => {
  const refs = frontEndImports();

  it("import parser recognises named, type-only and bare imports", () => {
    const parsed = parseImports(
      "cli/x.ts",
      `import { a as b, type C } from "../pipeline/pipeline.js";\nimport type { D } from "../report/report.js";\nimport "../sandbox/sandbox.js";\n// import { z } from "../prover/prover.js";`,
    );
    expect(parsed.map((p) => [p.resolved, p.typeOnly, p.names])).toEqual([
      ["pipeline/pipeline", false, ["a", "C"]],
      ["report/report", true, ["D"]],
      ["sandbox/sandbox", false, []],
    ]);
  });

  it("imports runResurrection only from src/pipeline, from a single module", () => {
    const from = new Set(refs.filter((r) => r.names.includes("runResurrection")).map((r) => r.resolved));
    for (const mod of from) expect(mod !== null && topDir(mod) === "pipeline").toBe(true);
    expect(from.size).toBeLessThanOrEqual(1);
  });

  it("imports scan only from src/scanner, from a single module (vacuous until the scanner exists)", () => {
    const from = new Set(refs.filter((r) => r.names.includes("scan")).map((r) => r.resolved));
    for (const mod of from) expect(mod !== null && topDir(mod) === "scanner").toBe(true);
    expect(from.size).toBeLessThanOrEqual(1);
  });

  it("imports no step module at runtime, except entry-point wiring files that build PipelineDeps", () => {
    const offenders = refs
      .filter((r) => !WIRING_ENTRIES.has(r.file))
      .filter((r) => !r.typeOnly)
      .filter((r) => !isReportSerializationOnly(r))
      .filter((r) => r.resolved !== null && STEP_MODULES.includes(topDir(r.resolved)))
      .map((r) => `${r.file} -> ${r.specifier}`);
    expect(offenders).toEqual([]);
  });
});
