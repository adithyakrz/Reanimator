// Dev only. Converts assets/hero-bg.png and assets/hero-subject.png to WebP in src/web/assets/img with headless Chrome. The originals stay untouched.
// Usage: node scripts/optimize-assets.mjs
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fail, findBrowser, launchBrowser } from "./lib/chrome.mjs";

const SOURCE_DIR = "assets";
const OUT_DIR = join("src", "web", "assets", "img");
const BASE_COLOR = [6, 10, 7];

const PAGE_SCRIPT = `
(async () => {
  const BASE = ${JSON.stringify(BASE_COLOR)};
  const load = (b64) => new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = () => rej(new Error("decode failed"));
    img.src = "data:image/png;base64," + b64;
  });
  const canvasOf = (img, width) => {
    const height = Math.round((img.naturalHeight * width) / img.naturalWidth);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    canvas.getContext("2d", { willReadFrequently: true }).drawImage(img, 0, 0, width, height);
    return canvas;
  };
  const webp = (canvas, quality) => canvas.toDataURL("image/webp", quality).split(",")[1];
  const darkenAndFade = (canvas, darken, fadeFrom) => {
    const ctx = canvas.getContext("2d");
    const { width, height } = canvas;
    const data = ctx.getImageData(0, 0, width, height);
    const px = data.data;
    for (let y = 0; y < height; y++) {
      const t = Math.max(0, (y / height - fadeFrom) / (1 - fadeFrom));
      const keep = (1 - darken) * (1 - t * t);
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        for (let c = 0; c < 3; c++) px[i + c] = BASE[c] + (px[i + c] - BASE[c]) * keep;
      }
    }
    ctx.putImageData(data, 0, 0);
  };
  const measureAlpha = (canvas) => {\n    const { width, height } = canvas;\n    const px = canvas.getContext("2d").getImageData(0, 0, width, height).data;\n    let count = 0;\n    for (let i = 3; i < px.length; i += 4) if (px[i] < 250) count++;\n    return count / (width * height);\n  };\n  const keyOutWhite = (canvas) => {
    const { width, height } = canvas;
    const ctx = canvas.getContext("2d");
    const data = ctx.getImageData(0, 0, width, height);
    const px = data.data;
    const stats = { transparent: 0 };
    for (let i = 3; i < px.length; i += 4) if (px[i] < 250) stats.transparent++;
    const isBackdrop = (i) => px[i + 3] < 10 || (px[i] > 226 && px[i + 1] > 226 && px[i + 2] > 226);
    const removed = new Uint8Array(width * height);
    const queue = [];
    const push = (x, y) => {
      const p = y * width + x;
      if (removed[p] || !isBackdrop(p * 4)) return;
      removed[p] = 1;
      queue.push(p);
    };
    for (let x = 0; x < width; x++) { push(x, 0); push(x, height - 1); }
    for (let y = 0; y < height; y++) { push(0, y); push(width - 1, y); }
    while (queue.length) {
      const p = queue.pop();
      const x = p % width, y = (p - x) / width;
      if (x > 0) push(x - 1, y);
      if (x < width - 1) push(x + 1, y);
      if (y > 0) push(x, y - 1);
      if (y < height - 1) push(x, y + 1);
    }
    for (let p = 0; p < removed.length; p++) if (removed[p]) px[p * 4 + 3] = 0;
    const RADIUS = 2;
    const original = new Uint8ClampedArray(px);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const p = y * width + x;
        if (removed[p]) continue;
        let near = false;
        for (let dy = -RADIUS; dy <= RADIUS && !near; dy++) {
          for (let dx = -RADIUS; dx <= RADIUS; dx++) {
            const nx = x + dx, ny = y + dy;
            if (nx >= 0 && ny >= 0 && nx < width && ny < height && removed[ny * width + nx]) { near = true; break; }
          }
        }
        if (!near) continue;
        const i = p * 4;
        const lightness = Math.min(original[i], original[i + 1], original[i + 2]);
        const alpha = Math.max(0, Math.min(1, (232 - lightness) / 60));
        px[i + 3] = Math.round(px[i + 3] * alpha);
      }
    }
    ctx.putImageData(data, 0, 0);
    return stats.transparent / (width * height);
  };
  return async (job) => {
    const img = await load(job.b64);
    if (job.kind === "bg") {
      const full = canvasOf(img, 1672);
      darkenAndFade(full, 0.12, 0.62);
      const shell = canvasOf(img, 1280);
      darkenAndFade(shell, 0.72, 0.5);
      return { files: { "hero-bg.webp": webp(full, 0.8), "shell-bg.webp": webp(shell, 0.55) } };
    }
    const canvas = canvasOf(img, 1200);
    const existingAlpha = measureAlpha(canvas);\n    if (existingAlpha < 0.01) keyOutWhite(canvas);
    return { existingAlpha, size: [canvas.width, canvas.height], files: { "hero-subject.webp": webp(canvas, 0.85) } };
  };
})()
`;

async function run(cdp, kind, file) {
  const b64 = readFileSync(join(SOURCE_DIR, file)).toString("base64");
  const factory = await cdp.send("Runtime.evaluate", { expression: PAGE_SCRIPT, returnByValue: false, awaitPromise: true });
  const call = await cdp.send("Runtime.callFunctionOn", {
    objectId: factory.result.objectId,
    functionDeclaration: "function (job) { return this(job); }",
    arguments: [{ value: { kind, b64 } }],
    awaitPromise: true,
    returnByValue: true,
  });
  if (call.exceptionDetails) fail(`Page error: ${JSON.stringify(call.exceptionDetails)}`);
  return call.result.value;
}

async function main() {
  if (typeof WebSocket === "undefined") fail("This script needs Node 22 or newer (global WebSocket).");
  const browser = findBrowser();
  if (browser === undefined) fail("No Chrome or Edge found. Install one or set CHROME_PATH.");
  mkdirSync(OUT_DIR, { recursive: true });
  const { cdp, dispose } = await launchBrowser(browser);
  try {
    for (const [kind, file] of [["bg", "hero-bg.png"], ["subject", "hero-subject.png"]]) {
      const result = await run(cdp, kind, file);
      if (result.existingAlpha !== undefined) {
        console.log(`${file}: ${(result.existingAlpha * 100).toFixed(1)}% of pixels were already transparent before keying`);
      }
      for (const [name, b64] of Object.entries(result.files)) {
        const out = join(OUT_DIR, name);
        writeFileSync(out, Buffer.from(b64, "base64"));
        console.log(`${out} ${(statSync(out).size / 1024).toFixed(0)} KiB`);
      }
    }
  } finally {
    await dispose();
  }
}
await main();

