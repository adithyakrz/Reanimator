// Usage: node scripts/screenshot.mjs --url <url> --out <png> [--width 1280] [--height 800] [--resurrect <Package_Spec>]
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

const BROWSER_CANDIDATES = {
  win32: [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  ],
  darwin: [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  ],
  linux: [
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/microsoft-edge",
  ],
};

const POLL_INTERVAL_MS = 500;
const JOB_TIMEOUT_MS = 10 * 60 * 1000;

function fail(message) {
  console.error(message);
  process.exit(1);
}

function parseArgs(argv) {
  const args = { width: "1280", height: "800" };
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (!flag.startsWith("--") || value === undefined) fail(`Invalid argument: ${flag}`);
    args[flag.slice(2)] = value;
  }
  if (!args.url) fail("Missing --url.");
  if (!args.out) fail("Missing --out.");
  for (const key of ["width", "height"]) {
    if (!/^[1-9]\d*$/.test(args[key])) fail(`--${key} must be a positive integer.`);
  }
  return args;
}

function findBrowser() {
  const fromEnv = process.env.CHROME_PATH;
  if (fromEnv && existsSync(fromEnv)) return fromEnv;
  return (BROWSER_CANDIDATES[process.platform] ?? []).find((p) => existsSync(p));
}

function isFinished(job) {
  if (job.status === "finished" || job.status === "error") return true;
  if (job.report !== undefined) return true;
  const statuses = Object.values(job.steps ?? {}).map((s) => s.status);
  return statuses.includes("failed") || (statuses.length > 0 && statuses.every((s) => s === "succeeded"));
}

async function resurrect(origin, packageSpec) {
  const start = await fetch(`${origin}/api/jobs`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ package: packageSpec }),
  });
  if (!start.ok) fail(`POST /api/jobs failed with status ${start.status}.`);
  const { jobId } = await start.json();
  const deadline = Date.now() + JOB_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const res = await fetch(`${origin}/api/jobs/${encodeURIComponent(jobId)}`);
    if (!res.ok) fail(`GET /api/jobs/${jobId} failed with status ${res.status}.`);
    if (isFinished(await res.json())) return jobId;
    await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
  }
  return fail(`Job ${jobId} did not finish in time.`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const browser = findBrowser();
  if (browser === undefined) fail("No Chrome or Edge found. Install one or set CHROME_PATH.");

  let url = args.url;
  if (args.resurrect !== undefined) {
    const jobId = await resurrect(new URL(url).origin, args.resurrect);
    url = url.replaceAll("{jobId}", encodeURIComponent(jobId));
  }

  const out = resolve(args.out);
  mkdirSync(dirname(out), { recursive: true });
  const result = spawnSync(
    browser,
    [
      "--headless",
      "--disable-gpu",
      "--hide-scrollbars",
      `--window-size=${args.width},${args.height}`,
      "--virtual-time-budget=5000",
      `--screenshot=${out}`,
      url,
    ],
    { stdio: "ignore" },
  );
  if (result.error) fail(`Could not start the browser: ${result.error.message}`);
  if (!existsSync(out)) fail("The browser did not write a screenshot.");
  console.log(out);
}

await main();
