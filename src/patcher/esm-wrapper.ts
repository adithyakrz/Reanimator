const RESERVED = new Set([
  "await", "break", "case", "catch", "class", "const", "continue", "debugger", "default", "delete",
  "do", "else", "enum", "export", "extends", "false", "finally", "for", "function", "if", "import",
  "in", "instanceof", "new", "null", "return", "super", "switch", "this", "throw", "true", "try",
  "typeof", "var", "void", "while", "with", "yield", "let", "static", "implements", "interface",
  "package", "private", "protected", "public", "arguments", "eval", "async", "of",
]);

const WRAPPER_LOCALS = new Set(["m", "require", "createRequire"]);

const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

function isSafeIdentifier(name: string): boolean {
  return IDENTIFIER.test(name) && !RESERVED.has(name) && !WRAPPER_LOCALS.has(name);
}

function toModuleSpecifier(path: string): string {
  const p = path.replace(/\\/g, "/");
  return p.startsWith(".") || p.startsWith("/") ? p : `./${p}`;
}

/** ESM string export names must be well-formed Unicode; a name with a lone surrogate cannot be exported. */
function isExportableName(name: string): boolean {
  return !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(name);
}

/** An alias prefix such that no export name starts with it, so `<prefix><i>` never collides with an export. */
function aliasPrefix(names: string[]): string {
  let prefix = "_e";
  while (names.some((n) => n.startsWith(prefix))) prefix = `_${prefix}`;
  return prefix;
}

export function generateEsmWrapper(exportNames: string[], cjsRelativePath: string): string {
  const lines = [
    "import { createRequire } from 'node:module';",
    "const require = createRequire(import.meta.url);",
    `const m = require(${JSON.stringify(toModuleSpecifier(cjsRelativePath))});`,
  ];
  const unique = [...new Set(exportNames)].filter((n) => n !== "default" && isExportableName(n));
  const prefix = aliasPrefix(unique);
  unique.forEach((name, i) => {
    if (isSafeIdentifier(name)) {
      lines.push(`export const ${name} = m.${name};`);
    } else {
      lines.push(`const ${prefix}${i} = m[${JSON.stringify(name)}];`);
      lines.push(`export { ${prefix}${i} as ${JSON.stringify(name)} };`);
    }
  });
  lines.push("export default m;");
  return lines.join("\n") + "\n";
}

export function diffExportNames(original: string[], esm: string[]): string[] {
  const have = new Set(esm);
  return [...new Set(original)].filter((n) => !have.has(n));
}
