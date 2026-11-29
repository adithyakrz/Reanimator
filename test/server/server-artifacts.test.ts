import { mkdtemp, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Deliverable, ResurrectOptions, ResurrectResult } from "../../src/pipeline/events.js";
import { buildStoppedReport } from "../../src/report/report.js";
import { startServer, type DashboardServer } from "../../src/server/server.js";
import { fakeReport } from "../doubles/fake-cli-deps.js";

interface Reply {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}

function get(port: number, urlPath: string): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method: "GET", path: urlPath }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on("error", reject);
    req.end();
  });
}

function post(port: number, body: unknown): Promise<string> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method: "POST", path: "/api/jobs", headers: { "Content-Type": "application/json" } }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => resolve((JSON.parse(Buffer.concat(chunks).toString("utf8")) as { jobId: string }).jobId));
    });
    req.on("error", reject);
    req.end(JSON.stringify(body));
  });
}

const TARBALL = Buffer.from([0x1f, 0x8b, 0x08, 0x00, 0x01, 0x02, 0x03]);
const DIFF = "--- a/package.json\n+++ b/package.json\n@@ -1,1 +1,1 @@\n-a\n+b\n";

describe("patched package downloads", () => {
  let server: DashboardServer | undefined;
  let dir: string;
  let finishNext: ((result: ResurrectResult) => void) | undefined;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "reanimator-artifacts-"));
    await writeFile(path.join(dir, "demo-1.0.0-reanimated.tgz"), TARBALL);
    await writeFile(path.join(dir, "patch.diff"), DIFF);
    await writeFile(path.join(dir, "package.json"), "{}");
  });

  afterEach(async () => {
    await server?.close();
    server = undefined;
    await rm(dir, { recursive: true, force: true });
  });

  const deliverable = (): Deliverable => ({
    tarball: { file: "demo-1.0.0-reanimated.tgz", path: path.join(dir, "demo-1.0.0-reanimated.tgz"), bytes: TARBALL.length },
    diff: { file: "patch.diff", path: path.join(dir, "patch.diff"), bytes: Buffer.byteLength(DIFF) },
    summary: { added: ["esm/index.mjs"], modified: ["package.json"], removed: [] },
    packageRoot: "patched/node_modules/demo",
    typesCondition: false,
  });

  function resurrect(options: ResurrectOptions): Promise<ResurrectResult> {
    return new Promise((resolve) => {
      finishNext = (result) => {
        options.onEvent?.({ type: "done", verdict: result.report.verdict, reportPaths: { json: path.join(dir, "r.json"), markdown: path.join(dir, "r.md") } });
        resolve(result);
      };
    });
  }

  async function boot(): Promise<number> {
    server = await startServer({ port: 0, webRoot: "missing-web-root", resurrect, scanner: { scan: () => Promise.reject(new Error("no scan")) } });
    return server.port;
  }

  async function finishedJob(port: number, result: ResurrectResult): Promise<string> {
    const id = await post(port, { package: "demo" });
    finishNext!(result);
    await new Promise((r) => setTimeout(r, 20));
    return id;
  }

  it("serves the tarball and the diff of a finished patched job with download headers", async () => {
    const port = await boot();
    const id = await finishedJob(port, { report: fakeReport("pass"), jobDir: dir, deliverable: deliverable() });

    const tgz = await get(port, `/api/jobs/${id}/package.tgz`);
    expect(tgz.status).toBe(200);
    expect(tgz.headers["content-type"]).toBe("application/gzip");
    expect(tgz.headers["content-disposition"]).toBe('attachment; filename="demo-1.0.0-reanimated.tgz"');
    expect(tgz.headers["content-length"]).toBe(String(TARBALL.length));
    expect(tgz.body.equals(TARBALL)).toBe(true);

    const diff = await get(port, `/api/jobs/${id}/patch.diff`);
    expect(diff.status).toBe(200);
    expect(diff.headers["content-type"]).toBe("text/x-diff; charset=utf-8");
    expect(diff.headers["content-disposition"]).toBe('attachment; filename="patch.diff"');
    expect(diff.body.toString("utf8")).toBe(DIFF);
  });

  it("puts the deliverable and its download links in the snapshot", async () => {
    const port = await boot();
    const id = await finishedJob(port, { report: fakeReport("pass"), jobDir: dir, deliverable: deliverable() });
    const snapshot = JSON.parse((await get(port, `/api/jobs/${id}`)).body.toString("utf8"));
    expect(snapshot.deliverable).toEqual({
      tarball: { file: "demo-1.0.0-reanimated.tgz", bytes: TARBALL.length },
      diff: { file: "patch.diff", bytes: Buffer.byteLength(DIFF) },
      summary: { added: ["esm/index.mjs"], modified: ["package.json"], removed: [] },
      packageRoot: "patched/node_modules/demo",
      typesCondition: false,
      downloads: { tarball: `/api/jobs/${id}/package.tgz`, diff: `/api/jobs/${id}/patch.diff` },
    });
    expect(JSON.stringify(snapshot)).not.toContain(dir.replace(/\\/g, "\\\\"));
  });

  it("returns 404 with the reason while the job is running", async () => {
    const port = await boot();
    const id = await post(port, { package: "demo" });
    const reply = await get(port, `/api/jobs/${id}/package.tgz`);
    expect(reply.status).toBe(404);
    expect(JSON.parse(reply.body.toString("utf8")).error).toMatch(/still running/);
    const snapshot = JSON.parse((await get(port, `/api/jobs/${id}`)).body.toString("utf8"));
    expect(snapshot.deliverable).toBeNull();
    finishNext!({ report: fakeReport("pass"), jobDir: dir, deliverable: null });
  });

  it("returns 404 with the stop reason for a job that stopped without patching", async () => {
    const port = await boot();
    const report = buildStoppedReport({
      package: { name: "uuid", version: "9.0.1" },
      generatedAt: "2024-06-07T00:00:00.000Z",
      seed: 1,
      seedSource: "user",
      casesPerProperty: 1,
      functionsTotal: 1,
      step: "patch",
      reason: "The package already ships both import and require entry points; there is nothing to patch (already dual).",
    });
    const id = await finishedJob(port, { report, jobDir: dir, deliverable: null });
    for (const leaf of ["package.tgz", "patch.diff"]) {
      const reply = await get(port, `/api/jobs/${id}/${leaf}`);
      expect(reply.status).toBe(404);
      expect(JSON.parse(reply.body.toString("utf8")).error).toMatch(/^No patched package: the run stopped at patch: .*already dual/);
    }
  });

  it("returns 404 with the pack failure when only the tarball is missing", async () => {
    const port = await boot();
    const partial = { ...deliverable(), tarball: null, unavailableReason: "Packing the patched package failed: boom" };
    const id = await finishedJob(port, { report: fakeReport("pass"), jobDir: dir, deliverable: partial });
    const reply = await get(port, `/api/jobs/${id}/package.tgz`);
    expect(reply.status).toBe(404);
    expect(JSON.parse(reply.body.toString("utf8")).error).toBe("The patched package is not available: Packing the patched package failed: boom");
    expect((await get(port, `/api/jobs/${id}/patch.diff`)).status).toBe(200);
  });

  it("returns 404 for unknown jobs and never maps the URL onto the filesystem", async () => {
    const port = await boot();
    expect((await get(port, "/api/jobs/nope/package.tgz")).status).toBe(404);
    const id = await finishedJob(port, { report: fakeReport("pass"), jobDir: dir, deliverable: deliverable() });
    for (const leaf of ["..%2f..%2fpackage.json", "..%2fpackage.json", "package.json", "constructor", "package.tgz/extra", "%2e%2e/package.tgz"]) {
      const reply = await get(port, `/api/jobs/${id}/${leaf}`);
      expect(reply.status, leaf).toBe(404);
      expect(reply.body.toString("utf8"), leaf).not.toBe("{}");
    }
  });
});
