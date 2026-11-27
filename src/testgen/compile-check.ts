import path from "node:path";
import ts from "typescript";

export interface CompileDiagnostic {
  file: string;
  line: number;
  message: string;
}

const PROJECT_ROOT = path.resolve(__dirname, "..", "..");
const ANCHOR_FILE = path.join(PROJECT_ROOT, "anchor.ts");

const OPTIONS: ts.CompilerOptions = {
  target: ts.ScriptTarget.ES2022,
  lib: ["lib.es2022.d.ts"],
  module: ts.ModuleKind.Node16,
  moduleResolution: ts.ModuleResolutionKind.Node16,
  strict: true,
  esModuleInterop: true,
  skipLibCheck: true,
  noEmit: true,
  types: ["node"],
  typeRoots: [path.join(PROJECT_ROOT, "node_modules", "@types")],
};

const declarationCache = new Map<string, ts.SourceFile>();

/** Declaration files are immutable for the life of the process, so they are parsed once; generated `.ts` files are always re-read. */
function cachingGetSourceFile(base: ts.CompilerHost["getSourceFile"]): ts.CompilerHost["getSourceFile"] {
  return (fileName, languageVersion, onError, shouldCreate) => {
    if (!fileName.endsWith(".d.ts")) return base(fileName, languageVersion, onError, shouldCreate);
    const cached = declarationCache.get(fileName);
    if (cached) return cached;
    const file = base(fileName, languageVersion, onError, shouldCreate);
    if (file) declarationCache.set(fileName, file);
    return file;
  };
}

/** Generated files may live outside the project, so `fast-check` is resolved from the project root. */
function createHost(): ts.CompilerHost {
  const host = ts.createCompilerHost(OPTIONS);
  host.getSourceFile = cachingGetSourceFile(host.getSourceFile.bind(host));
  host.resolveModuleNames = (names, containingFile) =>
    names.map(
      (name) =>
        ts.resolveModuleName(name, name === "fast-check" ? ANCHOR_FILE : containingFile, OPTIONS, host)
          .resolvedModule,
    );
  return host;
}

function toDiagnostic(d: ts.Diagnostic): CompileDiagnostic {
  const message = ts.flattenDiagnosticMessageText(d.messageText, "\n");
  if (!d.file || d.start === undefined) return { file: "", line: 0, message };
  const { line } = d.file.getLineAndCharacterOfPosition(d.start);
  return { file: d.file.fileName, line: line + 1, message };
}

export function checkCompiles(files: string[]): CompileDiagnostic[] {
  const program = ts.createProgram(files, OPTIONS, createHost());
  return ts.getPreEmitDiagnostics(program).map(toDiagnostic);
}
