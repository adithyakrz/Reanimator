/** Pure ESM wrapper generation and export-name diffing for the Patcher. */

const RESERVED = new Set([
  "await", "break", "case", "catch", "class", "const", "continue", "debugger", "default", "delete",
  "do", "else", "enum", "export", "extends", "false", "finally", "for", "function", "if", "import",
  "in", "instanceof", "new", "null", "return", "super", "switch", "this", "throw", "true", "try",
  "typeof", "var", "void", "while", "with", "yield", "let", "static", "implements", "interface",
  "package", "private", "protected", "public", "arguments", "eval", "async", "of",
]);

/** Names the wrapper itself declares at module scope. */
const WRAPPER_LOCALS = new Set(["m", "require", "createRequire"]);

const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

function isSafeIdentifier(name: string): boolean {
  return IDENTIFIER.test(name) && !RESERVED.has(name) && !WRAPPER_LOCALS.has(name);
}

function toModuleSpecifier(path: string): string {
  const p = path.replace(/\\/g, "/");
  return p.startsWith(".") || p.startsWith("/") ? p : `./${p}`;
}

/**
 * Generates the source of `esm/index.mjs`. Each export name is re-exported from the CommonJS module.
 * `default` is never copied from `m.default`; the default export is always the module itself.
 * Names that are not safe identifiers use a string export name (`export { _x as "a-b" }`).
 */
export function generateEsmWrapper(exportNames: string[], cjsRelativePath: string): string {
  const lines = [
    "import { createRequire } from 'node:module';",
    "const require = createRequire(import.meta.url);",
    `const m = require(${JSON.stringify(toModuleSpecifier(cjsRelativePath))});`,
  ];
  const unique = [...new Set(exportNames)].filter((n) => n !== "default");
  unique.forEach((name, i) => {
    if (isSafeIdentifier(name)) {
      lines.push(`export const ${name} = m.${name};`);
    } else {
      lines.push(`const _e${i} = m[${JSON.stringify(name)}];`);
      lines.push(`export { _e${i} as ${JSON.stringify(name)} };`);
    }
  });
  lines.push("export default m;");
  return lines.join("\n") + "\n";
}

/** Names present in `original` and absent from `esm`, in original order, without duplicates. */
export function diffExportNames(original: string[], esm: string[]): string[] {
  const have = new Set(esm);
  return [...new Set(original)].filter((n) => !have.has(n));
}
