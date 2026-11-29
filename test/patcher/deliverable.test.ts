import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  missingFromPack,
  packageRootLabel,
  packArgs,
  parsePackOutput,
  relativeToPackage,
  tarballFileName,
} from "../../src/patcher/deliverable.js";
import { withIgnoreScripts } from "../../src/sandbox/sandbox.js";

describe("deliverable helpers", () => {
  it("names the tarball <name>-<version>-reanimated.tgz", () => {
    expect(tarballFileName("is-odd", "3.0.1")).toBe("is-odd-3.0.1-reanimated.tgz");
    expect(tarballFileName("@scope/pkg", "1.0.0-beta.1")).toBe("scope-pkg-1.0.0-beta.1-reanimated.tgz");
    expect(tarballFileName("we:ird", "1.0.0+build")).toBe("we_ird-1.0.0_build-reanimated.tgz");
    expect(tarballFileName("..", "1")).not.toMatch(/^\./);
  });

  it("labels the package root inside patched/", () => {
    expect(packageRootLabel("left-pad")).toBe("patched/node_modules/left-pad");
    expect(packageRootLabel("@scope/pkg")).toBe("patched/node_modules/@scope/pkg");
  });

  it("packs into the job folder with a relative forward-slash destination", () => {
    const job = path.resolve("/tmp/job");
    const args = packArgs(path.join(job, "patched", "node_modules", "@scope", "pkg"), job);
    expect(args).toEqual(["pack", "--json", "--pack-destination", "../../../.."]);
    expect(args.join(" ")).not.toContain("\\");
    expect(packArgs(path.join(job, "patched", "node_modules", "x"), job)[3]).toBe("../../..");
  });

  it("always adds --ignore-scripts to npm pack", () => {
    const finalArgs = withIgnoreScripts(packArgs(path.resolve("/j/patched/node_modules/x"), path.resolve("/j")));
    expect(finalArgs).toContain("--ignore-scripts");
    expect(finalArgs.slice(0, 2)).toEqual(["pack", "--json"]);
  });

  it("reads the file name and file list from npm pack --json", () => {
    const stdout = JSON.stringify([{ filename: "scope-pkg-1.0.0.tgz", files: [{ path: "package.json" }, { path: "esm/index.mjs" }] }]);
    expect(parsePackOutput(`npm notice\n${stdout}\n`)).toEqual({ filename: "scope-pkg-1.0.0.tgz", files: ["package.json", "esm/index.mjs"] });
    const hostile = parsePackOutput(JSON.stringify([{ filename: "../..\\evil.tgz" }])).filename;
    expect(hostile).toBe(path.basename(hostile));
    expect(hostile).not.toMatch(/[\\/]/);
    expect(() => parsePackOutput("")).toThrow(/no JSON/);
    expect(() => parsePackOutput("[{}]")).toThrow(/file name/);
  });

  it("requires package.json and the ESM entry in the tarball", () => {
    expect(missingFromPack(["package.json", "esm/index.mjs", "index.js"])).toEqual([]);
    expect(missingFromPack(["package.json", "index.js"])).toEqual(["esm/index.mjs"]);
  });

  it("rewrites summary paths relative to the package root", () => {
    const summary = { added: ["node_modules/@s/p/esm/index.mjs"], modified: ["node_modules/@s/p/package.json", "package-lock.json"], removed: [] };
    expect(relativeToPackage(summary, "@s/p")).toEqual({ added: ["esm/index.mjs"], modified: ["package.json"], removed: [] });
  });
});
