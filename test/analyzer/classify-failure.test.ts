import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  classifyAnalyzeFailure,
  failureDetail,
  readPackageContents,
  type PackageContents,
} from "../../src/analyzer/classify-failure.js";

const plainCjs: PackageContents = {
  packageJson: { name: "plain", version: "1.0.0", main: "index.js" },
  files: ["package.json", "index.js", "lib/util.js"],
};

const viteLike: PackageContents = {
  packageJson: {
    name: "vite",
    version: "8.4.0",
    type: "module",
    exports: { ".": "./dist/node/index.js", "./client": { types: "./client.d.ts" }, "./package.json": "./package.json" },
  },
  files: ["package.json", "dist/node/index.js", "bin/vite.js"],
};

const gypPackage: PackageContents = {
  packageJson: { name: "addon", version: "2.0.0", main: "index.js", gypfile: true },
  files: ["package.json", "index.js", "binding.gyp", "src/addon.cc"],
};

const loadError = (message: string, code?: string, stack?: string) => ({
  name: "SandboxLoadError",
  message,
  ...(code === undefined ? {} : { code }),
  ...(stack === undefined ? {} : { stack }),
});

describe("classifyAnalyzeFailure", () => {
  it("classifies a missing .node binary (MODULE_NOT_FOUND) as native-addon, even without native files", () => {
    const e = loadError(
      "Cannot find module 'C:\\out\\bcrypt-5.1.1\\original\\node_modules\\bcrypt\\lib\\binding\\napi-v3\\bcrypt_lib.node'\nRequire stack:\n- C:\\out\\bcrypt-5.1.1\\original\\node_modules\\bcrypt\\bcrypt.js",
      "MODULE_NOT_FOUND",
    );
    expect(classifyAnalyzeFailure(e, plainCjs)).toBe("native-addon");
  });

  it("classifies the bindings package message as native-addon", () => {
    const e = loadError("Could not locate the bindings file. Tried:\n → /tmp/x/node_modules/sqlite3/build/node_sqlite3.node");
    expect(classifyAnalyzeFailure(e, plainCjs)).toBe("native-addon");
  });

  it("classifies ERR_DLOPEN_FAILED and an ABI mismatch as native-addon", () => {
    const abi =
      "The module '\\\\?\\C:\\x\\build\\Release\\addon.node' was compiled against a different Node.js version using NODE_MODULE_VERSION 108. This version of Node.js requires NODE_MODULE_VERSION 127.";
    expect(classifyAnalyzeFailure(loadError(abi, "ERR_DLOPEN_FAILED"), plainCjs)).toBe("native-addon");
    expect(classifyAnalyzeFailure(loadError("dlopen failed", "ERR_DLOPEN_FAILED"), plainCjs)).toBe("native-addon");
  });

  it("classifies a generic load error in a package with gypfile and binding.gyp as native-addon", () => {
    expect(classifyAnalyzeFailure(loadError("Cannot find module './build/Release/addon'", "MODULE_NOT_FOUND"), gypPackage)).toBe("native-addon");
    const onlyGyp: PackageContents = { packageJson: { main: "index.js" }, files: ["deps/binding.gyp", "index.js"] };
    expect(classifyAnalyzeFailure(loadError("boom"), onlyGyp)).toBe("native-addon");
  });

  it("classifies a load error in a package with a .node file or a native helper dependency as native-addon", () => {
    const withNode: PackageContents = { packageJson: { main: "index.js" }, files: ["index.js", "prebuilds/win32-x64/addon.node"] };
    expect(classifyAnalyzeFailure(loadError("boom"), withNode)).toBe("native-addon");
    for (const dep of ["bindings", "node-gyp-build", "prebuild-install", "node-addon-api", "nan"]) {
      const pkg: PackageContents = { packageJson: { main: "index.js", dependencies: { [dep]: "^1.0.0" } }, files: ["index.js"] };
      expect(classifyAnalyzeFailure(loadError("boom"), pkg), dep).toBe("native-addon");
    }
  });

  it("classifies ERR_REQUIRE_ESM as esm-only", () => {
    const e = loadError(
      "require() of ES Module C:\\out\\node_modules\\chalk\\source\\index.js from C:\\Reanimator\\dist\\sandbox\\runner.cjs not supported.",
      "ERR_REQUIRE_ESM",
    );
    expect(classifyAnalyzeFailure(e, plainCjs)).toBe("esm-only");
    expect(classifyAnalyzeFailure(loadError("Error [ERR_REQUIRE_ESM]: require() of ES Module x"), plainCjs)).toBe("esm-only");
  });

  it("classifies a vite-like package.json (type module, exports string, no main) as esm-only", () => {
    const e = loadError("Cannot find module 'C:\\out\\vite\\index.js' imported from C:\\Reanimator\\dist\\sandbox\\runner.cjs", "ERR_MODULE_NOT_FOUND");
    expect(classifyAnalyzeFailure(e, viteLike)).toBe("esm-only");
    const importOnly: PackageContents = { packageJson: { exports: { ".": { import: "./index.mjs", types: "./index.d.ts" } } }, files: ["index.mjs"] };
    expect(classifyAnalyzeFailure(loadError("x"), importOnly)).toBe("esm-only");
  });

  it("keeps not-found and no-testable-exports from the error type", () => {
    expect(classifyAnalyzeFailure({ name: "NpmPackageNotFoundError", message: "npm package not found: nope@1.0.0" }, plainCjs)).toBe("not-found");
    expect(classifyAnalyzeFailure({ name: "PackageNotFoundError", message: "Package not found: nope" }, { files: [] })).toBe("not-found");
    expect(classifyAnalyzeFailure({ name: "NoTestableExportsError", message: "No testable exports were found in x" }, plainCjs)).toBe("no-testable-exports");
  });

  it("classifies anything else as load-failed", () => {
    expect(classifyAnalyzeFailure(loadError("Cannot read properties of undefined (reading 'prototype')"), plainCjs)).toBe("load-failed");
    expect(classifyAnalyzeFailure(loadError("Cannot find module 'missing-peer'", "MODULE_NOT_FOUND"), plainCjs)).toBe("load-failed");
    expect(classifyAnalyzeFailure(loadError("node_modules/x/lib/index.js threw"), plainCjs)).toBe("load-failed");
  });
});

describe("failureDetail", () => {
  it("keeps the stack, adds the code when the stack lacks it, and appends stderr", () => {
    const stack = "TypeError: boom\n    at Object.<anonymous> (C:\\x\\index.js:1:7)";
    expect(failureDetail({ message: "boom", stack })).toBe(stack);
    expect(failureDetail({ message: "boom", code: "E_X", stack, stderr: "warning: y\n" })).toBe(`${stack}\ncode: E_X\n\nstderr:\nwarning: y`);
    expect(failureDetail({ message: "only message" })).toBe("only message");
  });
});

describe("readPackageContents", () => {
  let tmp: string | undefined;
  afterEach(async () => {
    if (tmp !== undefined) await rm(tmp, { recursive: true, force: true });
  });

  it("lists files with forward slashes, skips nested node_modules, and reads package.json", async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), "reanimator-contents-"));
    await mkdir(path.join(tmp, "build", "Release"), { recursive: true });
    await mkdir(path.join(tmp, "node_modules", "dep"), { recursive: true });
    await writeFile(path.join(tmp, "package.json"), JSON.stringify({ name: "n", gypfile: true }));
    await writeFile(path.join(tmp, "build", "Release", "addon.node"), "");
    await writeFile(path.join(tmp, "node_modules", "dep", "other.node"), "");
    const contents = await readPackageContents(tmp);
    expect(contents.packageJson).toEqual({ name: "n", gypfile: true });
    expect([...contents.files].sort()).toEqual(["build/Release/addon.node", "package.json"]);
  });
});
