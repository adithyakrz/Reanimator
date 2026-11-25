/** Pure package.json patch functions for the Patcher. */

export { generateEsmWrapper, diffExportNames } from "./esm-wrapper.js";

export interface PackageJson {
  name?: string;
  version?: string;
  type?: string;
  main?: string;
  module?: string;
  exports?: unknown;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  [key: string]: unknown;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function hasCondition(value: unknown, condition: string): boolean {
  if (Array.isArray(value)) return value.some((v) => hasCondition(v, condition));
  if (!isRecord(value)) return false;
  return Object.entries(value).some(([k, v]) => k === condition || (!k.startsWith(".") && hasCondition(v, condition)));
}

/** True when the root `exports` entry offers both `import` and `require` conditions. */
export function isDualPackage(pkgJson: PackageJson): boolean {
  const exp = pkgJson.exports;
  if (!isRecord(exp)) return Array.isArray(exp) && hasCondition(exp, "import") && hasCondition(exp, "require");
  const root = Object.keys(exp).some((k) => k.startsWith(".")) ? exp["."] : exp;
  return hasCondition(root, "import") && hasCondition(root, "require");
}

/** Returns a copy of `pkgJson` with the dual `exports` map and `module` added. Dependency fields are untouched. */
export function patchPackageJson(pkgJson: PackageJson, mainFile: string): PackageJson {
  const main = mainFile.replace(/\\/g, "/").replace(/^\.\//, "");
  return {
    ...pkgJson,
    module: "./esm/index.mjs",
    exports: {
      ".": { import: "./esm/index.mjs", require: `./${main}` },
      "./package.json": "./package.json",
      "./*": "./*",
    },
  };
}
