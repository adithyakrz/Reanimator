// Headless Chrome/Edge driven over DevTools. Needs Node 22+ (global WebSocket). Shared by the dev scripts.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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


export function fail(message) {
  console.error(message);
  process.exit(1);
}
export function findBrowser() {
  const fromEnv = process.env.CHROME_PATH;
  if (fromEnv && existsSync(fromEnv)) return fromEnv;
  return (BROWSER_CANDIDATES[process.platform] ?? []).find((p) => existsSync(p));
}

const START_TIMEOUT_MS = 15000;

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function waitForPort(profile) {
  const file = join(profile, "DevToolsActivePort");
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (existsSync(file)) return readFileSync(file, "utf8").split("\n")[0].trim();
    await sleep(100);
  }
  return fail("The browser did not open its DevTools port.");
}

export function connect(url) {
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
export async function closeBrowser(port, child, exited) {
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


export async function launchBrowser(browser) {
  const profile = mkdtempSync(join(tmpdir(), "reanimator-chrome-"));
  const child = spawn(
    browser,
    ["--headless", "--disable-gpu", "--hide-scrollbars", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"],
    { stdio: "ignore" },
  );
  const exited = new Promise((r) => child.once("exit", r));
  const port = await waitForPort(profile);
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const page = targets.find((t) => t.type === "page");
  const cdp = await connect(page.webSocketDebuggerUrl);
  const dispose = async () => {
    cdp.close();
    await closeBrowser(port, child, exited);
    try {
      rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    } catch {
      console.warn(`Could not remove the temporary browser profile ${profile}.`);
    }
  };
  return { cdp, dispose };
}
