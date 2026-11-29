/** Finds the CommonJS entry point of a package from its own package.json fields, without loading any package code. */

export interface EntryFields {
  type?: unknown;
  main?: unknown;
  exports?: unknown;
}

export type CjsEntry = { kind: "cjs"; file: string; from: "exports" | "main" | "index" } | { kind: "none" };

const NONE: CjsEntry = { kind: "none" };
const MAX_DEPTH = 8;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function isCjsFile(file: string, type: unknown): boolean {
  if (/\.cjs$/i.test(file)) return true;
  if (/\.mjs$/i.test(file)) return false;
  return type !== "module";
}

function rootTarget(exportsField: unknown): unknown {
  if (!isRecord(exportsField)) return exportsField;
  const keys = Object.keys(exportsField);
  return keys.some((k) => k.startsWith(".")) ? exportsField["."] : exportsField;
}

function pickTarget(value: unknown, viaRequire: boolean, type: unknown, depth: number): string | undefined {
  if (depth > MAX_DEPTH) return undefined;
  if (typeof value === "string") {
    if (/\.mjs$/i.test(value)) return undefined;
    return viaRequire || isCjsFile(value, type) ? value : undefined;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = pickTarget(item, viaRequire, type, depth + 1);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  if (!isRecord(value)) return undefined;
  for (const condition of ["require", "node", "default"]) {
    if (!(condition in value)) continue;
    const found = pickTarget(value[condition], viaRequire || condition === "require", type, depth + 1);
    if (found !== undefined) return found;
  }
  return undefined;
}

const nonEmptyString = (v: unknown): v is string => typeof v === "string" && v !== "";

export function resolveCjsEntry(pkg: EntryFields): CjsEntry {
  const root = rootTarget(pkg.exports);
  const fromExports = root === undefined || root === null ? undefined : pickTarget(root, false, pkg.type, 0);
  if (fromExports !== undefined) return { kind: "cjs", file: fromExports, from: "exports" };
  if (nonEmptyString(pkg.main)) {
    return isCjsFile(pkg.main, pkg.type) ? { kind: "cjs", file: pkg.main, from: "main" } : NONE;
  }
  if (root !== undefined) return NONE;
  return pkg.type === "module" ? NONE : { kind: "cjs", file: "index.js", from: "index" };
}

export function hasCommonJsEntry(pkg: EntryFields): boolean {
  return resolveCjsEntry(pkg).kind === "cjs";
}
