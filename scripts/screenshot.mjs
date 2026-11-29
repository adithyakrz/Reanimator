// Needs Node 22+ (global WebSocket). Sets the viewport through DevTools so the size is exact at any width.
// Usage: node scripts/screenshot.mjs --url <url> --out <png> [--width 1280] [--height 800] [--full true] [--settle 1500] [--resurrect <Package_Spec>] [--click <selector>]
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fail, findBrowser, launchBrowser, sleep } from "./lib/chrome.mjs";
const POLL_INTERVAL_MS = 500;
const JOB_TIMEOUT_MS = 10 * 60 * 1000;function parseArgs(argv) {
  const args = { width: "1280", height: "800", settle: "1500", full: "false" };
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (!flag.startsWith("--") || value === undefined) fail(`Invalid argument: ${flag}`);
    args[flag.slice(2)] = value;
  }
  if (!args.url) fail("Missing --url.");
  if (!args.out) fail("Missing --out.");
  for (const key of ["width", "height", "settle"]) {
    if (!/^[1-9]\d*$/.test(args[key])) fail(`--${key} must be a positive integer.`);
  }
  return args;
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

async function capture(browser, url, out, args) {
  const width = Number(args.width);
  const { cdp, dispose } = await launchBrowser(browser);
  try {
    await cdp.send("Page.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", { width, height: Number(args.height), deviceScaleFactor: 1, mobile: false });
    const loaded = cdp.once("Page.loadEventFired");
    await cdp.send("Page.navigate", { url });
    await loaded;
    await sleep(Number(args.settle));
    if (args.click !== undefined) {
      const clicked = await cdp.send("Runtime.evaluate", {
        expression: `(() => { const target = document.querySelector(${JSON.stringify(args.click)}); if (!target) return false; target.click(); return true; })()`,
        returnByValue: true,
      });
      if (clicked.result.value !== true) throw new Error(`No element matches --click ${args.click}.`);
      await sleep(Number(args.settle));
    }
    const probe = await cdp.send("Runtime.evaluate", {
      expression: "JSON.stringify({ inner: innerWidth, scroll: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight })",
      returnByValue: true,
    });
    const { inner, scroll, height } = JSON.parse(probe.result.value);
    if (args.full === "true") {
      await cdp.send("Emulation.setDeviceMetricsOverride", { width, height: Math.min(height, 6000), deviceScaleFactor: 1, mobile: false });
      await sleep(300);
    }
    const shot = await cdp.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(out, Buffer.from(shot.data, "base64"));
    return { inner, scroll };
  } finally {
    await dispose();
  }
}
async function main() {
  if (typeof WebSocket === "undefined") fail("This script needs Node 22 or newer (global WebSocket).");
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
  const { inner, scroll } = await capture(browser, url, out, args);
  if (!existsSync(out)) fail("The browser did not write a screenshot.");
  console.log(out);
  console.log(`viewport ${inner}px wide, page ${scroll}px wide${scroll > inner ? " (horizontal overflow)" : ""}`);
}
await main();
