// Needs Node 22+ (global WebSocket). Sets the viewport through DevTools so the size is exact at any width.
// Usage: node scripts/screenshot.mjs --url <url> --out <png> [--width 1280] [--height 800] [--resurrect <Package_Spec>]
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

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

const SETTLE_MS = 1500;
const START_TIMEOUT_MS = 15000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForPort(profile) {
  const file = join(profile, "DevToolsActivePort");
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (existsSync(file)) return readFileSync(file, "utf8").split("\n")[0].trim();
    await sleep(100);
  }
  return fail("The browser did not open its DevTools port.");
}

function connect(url) {
  return new Promise((resolveSocket, reject) => {
    const socket = new WebSocket(url);
    const pending = new Map();
    const waiting = [];
    let nextId = 1;
    socket.onmessage = (message) => {
      const data = JSON.parse(message.data);
      if (data.id !== undefined) {
        pending.get(data.id)?.(data);
        pending.delete(data.id);
        return;
      }
      for (const w of waiting.filter((x) => x.method === data.method)) w.resolve();
    };
    socket.onerror = () => reject(new Error("DevTools connection failed."));
    socket.onopen = () =>
      resolveSocket({
        send: (method, params = {}) =>
          new Promise((res, rej) => {
            const id = nextId++;
            pending.set(id, (reply) => (reply.error ? rej(new Error(reply.error.message)) : res(reply.result)));
            socket.send(JSON.stringify({ id, method, params }));
          }),
        once: (method) => new Promise((res) => waiting.push({ method, resolve: res })),
        close: () => socket.close(),
      });
  });
}

// Killing only the main process leaves Chrome helpers holding the profile folder on Windows.
async function closeBrowser(port, child, exited) {
  if (port !== undefined) {
    try {
      const version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
      const cdp = await connect(version.webSocketDebuggerUrl);
      await cdp.send("Browser.close").catch(() => undefined);
      cdp.close();
    } catch {
      child.kill();
    }
  } else {
    child.kill();
  }
  await Promise.race([exited, sleep(5000)]);
  await sleep(500);
}

async function capture(browser, url, out, width, height) {
  const profile = mkdtempSync(join(tmpdir(), "reanimator-shot-"));
  const child = spawn(
    browser,
    ["--headless", "--disable-gpu", "--hide-scrollbars", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"],
    { stdio: "ignore" },
  );
  const exited = new Promise((r) => child.once("exit", r));
  let port;
  try {
    port = await waitForPort(profile);
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const page = targets.find((t) => t.type === "page");
    const cdp = await connect(page.webSocketDebuggerUrl);
    await cdp.send("Page.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
    const loaded = cdp.once("Page.loadEventFired");
    await cdp.send("Page.navigate", { url });
    await loaded;
    await sleep(SETTLE_MS);
    const probe = await cdp.send("Runtime.evaluate", {
      expression: "JSON.stringify({ inner: innerWidth, scroll: document.documentElement.scrollWidth })",
      returnByValue: true,
    });
    const { inner, scroll } = JSON.parse(probe.result.value);
    const shot = await cdp.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(out, Buffer.from(shot.data, "base64"));
    cdp.close();
    return { inner, scroll };
  } finally {
    await closeBrowser(port, child, exited);
    try {
      rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    } catch {
      console.warn(`Could not remove the temporary browser profile ${profile}.`);
    }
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
  const { inner, scroll } = await capture(browser, url, out, Number(args.width), Number(args.height));
  if (!existsSync(out)) fail("The browser did not write a screenshot.");
  console.log(out);
  console.log(`viewport ${inner}px wide, page ${scroll}px wide${scroll > inner ? " (horizontal overflow)" : ""}`);
}

await main();