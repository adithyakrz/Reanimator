import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

export type FileHashMap = Record<string, string>;

export interface PatchSummary {
  added: string[];
  modified: string[];
  removed: string[];
}

async function walk(root: string, rel: string, out: FileHashMap): Promise<void> {
  const entries = await readdir(join(root, rel), { withFileTypes: true });
  for (const e of entries) {
    const childRel = rel === "" ? e.name : `${rel}/${e.name}`;
    if (e.isDirectory()) await walk(root, childRel, out);
    else if (e.isFile()) {
      const data = await readFile(join(root, childRel));
      out[childRel] = createHash("sha256").update(data).digest("hex");
    }
  }
}

export async function hashTree(dir: string): Promise<FileHashMap> {
  const out: FileHashMap = {};
  await walk(dir, "", out);
  return out;
}

const has = (m: FileHashMap, k: string): boolean => Object.prototype.hasOwnProperty.call(m, k);
const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export function diffTrees(before: FileHashMap, after: FileHashMap): PatchSummary {
  const added = Object.keys(after).filter((k) => !has(before, k));
  const removed = Object.keys(before).filter((k) => !has(after, k));
  const modified = Object.keys(after).filter((k) => has(before, k) && before[k] !== after[k]);
  return { added: added.sort(byCodeUnit), modified: modified.sort(byCodeUnit), removed: removed.sort(byCodeUnit) };
}
