import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { placeJobDir, renameWithRetry } from "../../src/pipeline/pipeline.js";

const errno = (code: string): NodeJS.ErrnoException => Object.assign(new Error(code), { code });

describe("placeJobDir", () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "reanimator-place-"));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  const makeDir = async (name: string, content: string): Promise<string> => {
    const dir = path.join(root, name);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, "marker.txt"), content);
    return dir;
  };

  it("replaces an existing job folder and leaves no aside folder behind", async () => {
    await makeDir("job", "old");
    const staging = await makeDir(".staging-1", "new");
    await placeJobDir(staging, path.join(root, "job"));
    expect(await readFile(path.join(root, "job", "marker.txt"), "utf8")).toBe("new");
    expect((await readdir(root)).sort()).toEqual(["job"]);
  });

  it("keeps the earlier job folder when the new one cannot be placed", async () => {
    const finalDir = await makeDir("job", "old");
    await expect(placeJobDir(path.join(root, "missing"), finalDir)).rejects.toThrow();
    expect(await readFile(path.join(finalDir, "marker.txt"), "utf8")).toBe("old");
    expect(await readdir(root)).toEqual(["job"]);
  });

  it("copies the folder when rename stays blocked, and keeps the old one if that fails too", async () => {
    const blocked = async (): Promise<void> => {
      throw errno("EPERM");
    };
    const finalDir = await makeDir("job", "old");
    const staging = await makeDir(".staging-2", "new");
    await placeJobDir(staging, finalDir, blocked, [1]);
    expect(await readFile(path.join(finalDir, "marker.txt"), "utf8")).toBe("new");
    expect((await readdir(root)).sort()).toEqual(["job"]);

    await expect(placeJobDir(path.join(root, "missing"), finalDir, blocked, [1])).rejects.toThrow();
    expect(await readFile(path.join(finalDir, "marker.txt"), "utf8")).toBe("new");
    expect(await readdir(root)).toEqual(["job"]);
  });

  it("retries a rename that fails with EPERM, EBUSY or EACCES", async () => {
    const codes = ["EPERM", "EBUSY", "EACCES"];
    let calls = 0;
    await renameWithRetry(
      "a",
      "b",
      async () => {
        if (calls < codes.length) throw errno(codes[calls++]!);
        calls++;
      },
      [1, 1, 1],
    );
    expect(calls).toBe(4);
  });

  it("does not retry other errors and gives up after the backoff is used", async () => {
    let calls = 0;
    await expect(
      renameWithRetry("a", "b", async () => {
        calls++;
        throw errno("ENOENT");
      }, [1, 1]),
    ).rejects.toThrow("ENOENT");
    expect(calls).toBe(1);
    calls = 0;
    await expect(
      renameWithRetry("a", "b", async () => {
        calls++;
        throw errno("EBUSY");
      }, [1, 1]),
    ).rejects.toThrow("EBUSY");
    expect(calls).toBe(3);
  });
});
