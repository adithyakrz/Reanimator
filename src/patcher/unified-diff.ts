/** Unified line diff (git-style `---`/`+++` headers, `@@` hunks) for the patch.diff deliverable. */

export const DIFF_CONTEXT = 3;
export const MAX_DIFF_FILE_BYTES = 512 * 1024;
export const NOT_SHOWN = "Binary or large file not shown";
const MAX_LCS_CELLS = 4_000_000;
const NO_NEWLINE = "\\ No newline at end of file";

export interface DiffFile {
  path: string;
  before: Uint8Array | null;
  after: Uint8Array | null;
}

type OpKind = " " | "-" | "+";
interface Op {
  kind: OpKind;
  line: string;
}

const op = (kind: OpKind) => (line: string): Op => ({ kind, line });

export function decodeText(bytes: Uint8Array): string | null {
  if (bytes.length > MAX_DIFF_FILE_BYTES || bytes.includes(0)) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/** Lines keep their "\n", so a last line without one compares unequal to the same line with one. */
export function splitLines(text: string): string[] {
  return text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
}

function lcsOps(a: string[], b: string[]): Op[] {
  if (a.length * b.length > MAX_LCS_CELLS) return [...a.map(op("-")), ...b.map(op("+"))];
  const width = b.length + 1;
  const table = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      table[i * width + j] =
        a[i] === b[j] ? table[(i + 1) * width + j + 1] + 1 : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
    }
  }
  const ops: Op[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      ops.push(op(" ")(a[i++]));
      j++;
    } else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) ops.push(op("-")(a[i++]));
    else ops.push(op("+")(b[j++]));
  }
  return [...ops, ...a.slice(i).map(op("-")), ...b.slice(j).map(op("+"))];
}

export function diffLines(a: string[], b: string[]): Op[] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  return [...a.slice(0, start).map(op(" ")), ...lcsOps(a.slice(start, endA), b.slice(start, endB)), ...a.slice(endA).map(op(" "))];
}

function changeGroups(ops: Op[], context: number): [number, number][] {
  const changes = ops.flatMap((o, i) => (o.kind === " " ? [] : [i]));
  const groups: [number, number][] = [];
  for (const index of changes) {
    const last = groups[groups.length - 1];
    if (last !== undefined && index - last[1] - 1 <= 2 * context) last[1] = index;
    else groups.push([index, index]);
  }
  return groups;
}

function range(ops: Op[], from: number, to: number, skip: OpKind): string {
  const before = ops.slice(0, from).filter((o) => o.kind !== skip).length;
  const count = ops.slice(from, to).filter((o) => o.kind !== skip).length;
  return `${count === 0 ? before : before + 1},${count}`;
}

function formatLine(o: Op): string[] {
  const body = `${o.kind}${o.line.endsWith("\n") ? o.line.slice(0, -1) : o.line}`;
  return o.line.endsWith("\n") ? [body] : [body, NO_NEWLINE];
}

export function formatHunks(ops: Op[], context: number = DIFF_CONTEXT): string[] {
  return changeGroups(ops, context).flatMap(([first, last]) => {
    const from = Math.max(0, first - context);
    const to = Math.min(ops.length, last + context + 1);
    const header = `@@ -${range(ops, from, to, "+")} +${range(ops, from, to, "-")} @@`;
    return [header, ...ops.slice(from, to).flatMap(formatLine)];
  });
}

function headers(file: DiffFile): string[] {
  return [file.before === null ? "--- /dev/null" : `--- a/${file.path}`, file.after === null ? "+++ /dev/null" : `+++ b/${file.path}`];
}

function sameBytes(a: Uint8Array | null, b: Uint8Array | null): boolean {
  if (a === null || b === null) return a === b;
  return a.length === b.length && a.every((byte, i) => byte === b[i]);
}

export function fileDiff(file: DiffFile): string {
  if (sameBytes(file.before, file.after)) return "";
  const before = file.before === null ? "" : decodeText(file.before);
  const after = file.after === null ? "" : decodeText(file.after);
  if (before === null || after === null) return [...headers(file), NOT_SHOWN].join("\n") + "\n";
  return [...headers(file), ...formatHunks(diffLines(splitLines(before), splitLines(after)))].join("\n") + "\n";
}

export function unifiedDiff(files: readonly DiffFile[]): string {
  return files.map(fileDiff).join("");
}
