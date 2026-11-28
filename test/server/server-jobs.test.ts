import { mkdtemp, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ResurrectOptions, ResurrectResult } from "../../src/pipeline/events.js";
import type { Verdict } from "../../src/report/report.js";
import { startServer, type DashboardServer } from "../../src/server/server.js";
import { fakeResurrectResult } from "../doubles/fake-cli-deps.js";

interface Reply {
  status: number;
  json: any;
}

function request(port: number, method: string, urlPath: string, body?: unknown): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method, path: urlPath, headers: { "Content-Type": "application/json" } }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, json: JSON.parse(Buffer.concat(chunks).toString("utf8") || "null") }));
    });
    req.on("error", reject);
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

const BEHAVIOR_SPEC = {
  schemaVersion: 1,
  package: { name: "fake", version: "1.0.0" },
  moduleFormat: "commonjs",
  functions: [
    {
      name: "pad",
      moduleFormat: "commonjs",
      parameters: [
        { name: "str", slot: { type: "string", provenance: "declared" } },
        { name: "len", slot: { type: "number", provenance: "declared" } },
      ],
    },
  ],
};

describe("dashboard server job history", () => {
  let server: DashboardServer | undefined;
  let dir: string;
  let pending: Array<(verdict: Verdict) => void>;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "reanimator-jobs-"));
    await writeFile(path.join(dir, "behavior-spec.json"), JSON.stringify(BEHAVIOR_SPEC));
    pending = [];
  });

  afterEach(async () => {
    await server?.close();
    server = undefined;
    await rm(dir, { recursive: true, force: true });
  });

  function resurrect(options: ResurrectOptions): Promise<ResurrectResult> {
    return new Promise((resolve) => {
      pending.push((verdict) => {
        options.onEvent?.({ type: "done", verdict, reportPaths: { json: path.join(dir, "report.json"), markdown: path.join(dir, "report.md") } });
        resolve(fakeResurrectResult(verdict));
      });
    });
  }

  async function boot(): Promise<number> {
    server = await startServer({
      port: 0,
      webRoot: "missing-web-root",
      resurrect,
      scanner: { scan: () => Promise.reject(new Error("scanner must not run")) },
    });
    return server.port;
  }

  async function start(port: number, packageName: string): Promise<string> {
    const res = await request(port, "POST", "/api/jobs", { package: packageName });
    expect(res.status).toBe(202);
    return res.json.jobId;
  }

  async function finishNext(port: number, jobId: string, verdict: Verdict): Promise<void> {
    pending.shift()!(verdict);
    for (let i = 0; i < 200; i++) {
      if ((await request(port, "GET", `/api/jobs/${jobId}`)).json.status !== "running") return;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error("job did not finish");
  }

  it("lists no jobs on a new server", async () => {
    const port = await boot();

    const res = await request(port, "GET", "/api/jobs");

    expect(res).toEqual({ status: 200, json: [] });
  });

  it("lists started jobs newest first with status, verdict, and totals", async () => {
    const port = await boot();
    const first = await start(port, "left-pad");
    await finishNext(port, first, "pass");
    await new Promise((r) => setTimeout(r, 5));
    const second = await start(port, "other-pkg");

    const { json } = await request(port, "GET", "/api/jobs");

    expect(json.map((j: any) => j.jobId)).toEqual([second, first]);
    expect(json[0]).toMatchObject({ package: "other-pkg", status: "running", verdict: null, totals: null });
    expect(json[1]).toMatchObject({
      package: "left-pad",
      status: "finished",
      verdict: "pass",
      totals: { functionsCompared: 1, functionsTotal: 1, cases: 0, mismatches: 0, timeouts: 0 },
    });
    expect(Date.parse(json[0].startedAt)).toBeGreaterThanOrEqual(Date.parse(json[1].startedAt));
  });

  it("includes startedAt, status, verdict, and logsDropped in a job snapshot", async () => {
    const port = await boot();
    const id = await start(port, "left-pad");

    const running = await request(port, "GET", `/api/jobs/${id}`);
    await finishNext(port, id, "fail");
    const finished = await request(port, "GET", `/api/jobs/${id}`);

    expect(running.json).toMatchObject({ status: "running", verdict: null, logsDropped: 0 });
    expect(Number.isNaN(Date.parse(running.json.startedAt))).toBe(false);
    expect(finished.json).toMatchObject({ status: "finished", verdict: "fail", logsDropped: 0, startedAt: running.json.startedAt });
  });

  it("answers 409 to a second job while one is running", async () => {
    const port = await boot();
    await start(port, "left-pad");

    const second = await request(port, "POST", "/api/jobs", { package: "other-pkg" });

    expect(second.status).toBe(409);
    expect(pending).toHaveLength(1);
  });

  it("answers 404 for an unknown job id", async () => {
    const port = await boot();

    expect((await request(port, "GET", "/api/jobs/nope")).status).toBe(404);
    expect((await request(port, "GET", "/api/jobs/nope/behavior-spec")).status).toBe(404);
  });

  it("answers 404 for the behavior spec before the job ends and the function list after", async () => {
    const port = await boot();
    const id = await start(port, "left-pad");

    const before = await request(port, "GET", `/api/jobs/${id}/behavior-spec`);
    await finishNext(port, id, "pass");
    const after = await request(port, "GET", `/api/jobs/${id}/behavior-spec`);

    expect(before.status).toBe(404);
    expect(after).toEqual({ status: 200, json: { functions: [{ name: "pad", parameterCount: 2, moduleFormat: "commonjs" }] } });
  });
});
