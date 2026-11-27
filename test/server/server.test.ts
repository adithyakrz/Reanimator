import http from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import type { JobEvent, ResurrectOptions, ResurrectResult } from "../../src/pipeline/events.js";
import { startServer, type DashboardServer } from "../../src/server/server.js";
import { fakeResurrectResult } from "../doubles/fake-cli-deps.js";

interface Received {
  id: number;
  type: string;
  at: number;
}

interface SseClient {
  received: Received[];
  waitFor(count: number): Promise<void>;
  close(): void;
}

interface FakePipeline {
  resurrect(options: ResurrectOptions): Promise<ResurrectResult>;
  calls: ResurrectOptions[];
  emit(event: JobEvent): void;
  finish(): void;
}

const step = (name: "analyze" | "test", status: "running" | "succeeded"): JobEvent => ({
  type: "step",
  step: name,
  status,
  at: "2024-06-07T00:00:00.000Z",
});

function fakePipeline(): FakePipeline {
  const calls: ResurrectOptions[] = [];
  let release: () => void = () => undefined;
  return {
    calls,
    resurrect: (options) => {
      calls.push(options);
      return new Promise((resolve) => {
        release = () => {
          options.onEvent?.({ type: "done", verdict: "pass", reportPaths: { json: "r.json", markdown: "r.md" } });
          resolve(fakeResurrectResult("pass"));
        };
      });
    },
    emit: (event) => calls[0]?.onEvent?.(event),
    finish: () => release(),
  };
}

function request(port: number, method: string, path: string, body?: unknown): Promise<{ status: number; json: any }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method, path, headers: { "Content-Type": "application/json" } }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, json: JSON.parse(Buffer.concat(chunks).toString("utf8") || "null") }));
    });
    req.on("error", reject);
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

function connectSse(port: number, jobId: string, lastEventId?: number): Promise<SseClient> {
  return new Promise((resolve, reject) => {
    const received: Received[] = [];
    const waiters: { count: number; resolve: () => void }[] = [];
    const headers = lastEventId === undefined ? {} : { "Last-Event-ID": String(lastEventId) };
    const req = http.get({ host: "127.0.0.1", port, path: `/api/jobs/${jobId}/events`, headers }, (res) => {
      let buffer = "";
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => {
        buffer += chunk;
        let end = buffer.indexOf("\n\n");
        while (end >= 0) {
          const block = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          const id = /^id: (\d+)$/m.exec(block);
          const type = /^event: (\w+)$/m.exec(block);
          if (id && type) received.push({ id: Number(id[1]), type: type[1] as string, at: Date.now() });
          end = buffer.indexOf("\n\n");
        }
        for (const w of waiters.filter((x) => received.length >= x.count)) w.resolve();
      });
      resolve({
        received,
        waitFor: (count) =>
          received.length >= count ? Promise.resolve() : new Promise((r) => waiters.push({ count, resolve: r })),
        close: () => req.destroy(),
      });
    });
    req.on("error", (e) => {
      if ((e as NodeJS.ErrnoException).code !== "ECONNRESET") reject(e);
    });
  });
}

describe("dashboard server jobs", () => {
  let server: DashboardServer | undefined;
  const clients: SseClient[] = [];

  afterEach(async () => {
    for (const c of clients.splice(0)) c.close();
    await server?.close();
    server = undefined;
  });

  async function boot(pipeline: FakePipeline): Promise<number> {
    server = await startServer({
      port: 0,
      webRoot: "missing-web-root",
      resurrect: pipeline.resurrect,
      scanner: { scan: () => Promise.reject(new Error("scanner must not run")) },
    });
    return server.port;
  }

  async function connect(port: number, jobId: string, lastEventId?: number): Promise<SseClient> {
    const client = await connectSse(port, jobId, lastEventId);
    clients.push(client);
    return client;
  }

  it("starts one pipeline job and answers 202 with a job id", async () => {
    const pipeline = fakePipeline();
    const port = await boot(pipeline);

    const res = await request(port, "POST", "/api/jobs", { package: "left-pad", seed: 7 });

    expect(res.status).toBe(202);
    expect(typeof res.json.jobId).toBe("string");
    expect(pipeline.calls).toHaveLength(1);
    expect(pipeline.calls[0]?.packageSpec).toBe("left-pad");
    expect(pipeline.calls[0]?.seed).toBe(7);
    pipeline.finish();
  });

  it("rejects a second concurrent job with 409 and does not start the pipeline again", async () => {
    const pipeline = fakePipeline();
    const port = await boot(pipeline);
    await request(port, "POST", "/api/jobs", { package: "left-pad" });

    const second = await request(port, "POST", "/api/jobs", { package: "other-pkg" });

    expect(second.status).toBe(409);
    expect(pipeline.calls).toHaveLength(1);
    pipeline.finish();
  });

  it("accepts a new job once the previous one has finished", async () => {
    const pipeline = fakePipeline();
    const port = await boot(pipeline);
    const first = await request(port, "POST", "/api/jobs", { package: "left-pad" });
    const stream = await connect(port, first.json.jobId);
    pipeline.finish();
    await stream.waitFor(1);

    const second = await request(port, "POST", "/api/jobs", { package: "left-pad" });

    expect(second.status).toBe(202);
    pipeline.finish();
  });

  it("delivers an SSE event less than 1 second after the pipeline emits it", async () => {
    const pipeline = fakePipeline();
    const port = await boot(pipeline);
    const { json } = await request(port, "POST", "/api/jobs", { package: "left-pad" });
    const stream = await connect(port, json.jobId);

    const emittedAt = Date.now();
    pipeline.emit(step("analyze", "running"));
    await stream.waitFor(1);

    expect(stream.received[0]?.type).toBe("step");
    expect((stream.received[0]?.at ?? Infinity) - emittedAt).toBeLessThan(1000);
    pipeline.finish();
  });

  it("replays only the missed events when a client reconnects with Last-Event-ID", async () => {
    const pipeline = fakePipeline();
    const port = await boot(pipeline);
    const { json } = await request(port, "POST", "/api/jobs", { package: "left-pad" });
    const first = await connect(port, json.jobId);
    pipeline.emit(step("analyze", "running"));
    await first.waitFor(1);
    first.close();

    pipeline.emit(step("analyze", "succeeded"));
    pipeline.emit(step("test", "running"));
    const second = await connect(port, json.jobId, 1);
    await second.waitFor(2);
    pipeline.finish();
    await second.waitFor(3);

    expect(first.received.map((e) => e.id)).toEqual([1]);
    expect(second.received.map((e) => e.id)).toEqual([2, 3, 4]);
    expect(second.received.map((e) => e.type)).toEqual(["step", "step", "done"]);
  });

  it("rejects non-npm package sources with 400 without starting the pipeline", async () => {
    const pipeline = fakePipeline();
    const port = await boot(pipeline);

    const res = await request(port, "POST", "/api/jobs", { package: "github:user/repo" });

    expect(res.status).toBe(400);
    expect(pipeline.calls).toHaveLength(0);
  });
});
