import { spawnSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";

const tsc = ["node_modules/typescript/bin/tsc"];

function compile(project) {
  const result = spawnSync(process.execPath, [...tsc, "-p", project], { stdio: "inherit" });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

compile("tsconfig.json");

// The web program also emits the modules it imports types from; compile to a scratch dir so they do not overwrite the CommonJS build.
rmSync("dist/web", { recursive: true, force: true });
rmSync("dist/.web-build", { recursive: true, force: true });
compile("tsconfig.web.json");
cpSync("dist/.web-build/web", "dist/web", { recursive: true });
rmSync("dist/.web-build", { recursive: true, force: true });

writeFileSync("dist/web/package.json", '{"type":"module"}\n');
copyFileSync("src/web/index.html", "dist/web/index.html");
copyFileSync("src/web/styles.css", "dist/web/styles.css");
if (existsSync("src/web/assets")) cpSync("src/web/assets", "dist/web/assets", { recursive: true });
mkdirSync("dist/sandbox", { recursive: true });
copyFileSync("src/sandbox/runner.cjs", "dist/sandbox/runner.cjs");
