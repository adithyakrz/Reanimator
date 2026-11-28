import http from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import type { JobEvent, ResurrectOptions, ResurrectResult } from "../../src/pipeline/events.js";
import { LOG_CAP } from "../../src/server/jobs.js";
import { startServer, type DashboardServer } from "../../src/server/server.js";
import { fakeResurrectResult } from "../doubles/fake-cli-deps.js";

interface Received {
  id: number;
  type: string;
  data: any;
}

interface SseClient {
  received: Received[];
  waitFor(count: number): Promise<void>;
  isOpen(): boolean;
  close(): void;
}

const AT = "2024-06-07T00:00:00.000Z";
const log = (message: string): JobEvent => ({ type: "log", step: "test", level: "info", message, at: AT });
const step = (name: "analyze" | "test", status: "running" | "succeeded"): JobEvent => ({ type: "step", step: name, status, at: AT });

function fakePipeline() {
  let options: ResurrectOptions | undefined;
  let release: () => void = () => undefined;
  return {
    resurrect: (o: ResurrectOptions): Promise<ResurrectResult> => {
      options = o;
      return new Promise((resolve) => {
        release = () => {
          o.onEvent?.({ type: "done", verdict: "pass", reportPaths: { json: "r.json", markdown: "r.md" } });
          resolve(fakeResurrectResult("pass"));
        };
      });
    },
    emit: (event: JobEvent) => options?.onEvent?.(event),
    finish: () => release(),
  };
}

function getJson(port: number, path: string): Promise<any> {
  return new Promise((resolve, reject) => {
    http
      .get({ host: "127.0.0.1", port, path }, (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => resolve(JSON.parse(Buffer.concat(chunks).toString("utf8"))));
      })
      .on("error", reject);
  });
}

function startJob(port: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method: "POST", path: "/api/jobs", headers: { "Content-Type": "application/json" } }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")).jobId));
    });
    req.on("error", reject);
    req.end(JSON.stringify({ package: "left-pad" }));
  });
}

function connectSse(port: number, jobId: string, lastEventId?: number): Promise<SseClient> {
  return new Promise((resolve, reject) => {
    const received: Received[] = [];
    const waiters: { count: number; resolve: () => void }[] = [];
    const headers = lastEventId === undefined ? {} : { "Last-Event-ID": String(lastEventId) };
    let open = true;
    const req = http.get({ host: "127.0.0.1", port, path: `/api/jobs/${jobId}/events`, headers }, (res) => {
      let buffer = "";
      res.setEncoding("utf8");
      res.on("close", () => {
        open = false;
      });
      res.on("data", (chunk: string) => {
        buffer += chunk;
        let end = buffer.indexOf("\n\n");
        while (end >= 0) {
          const block = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          const id = /^id: (\d+)$/m.exec(block);
          const type = /^event: (\w+)$/m.exec(block);
          const data = /^data: (.*)$/m.exec(block);
          if (id && type && data) received.push({ id: Number(id[1]), type: type[1] as string, data: JSON.parse(data[1] as string) });
          end = buffer.indexOf("\n\n");
        }
        for (const w of waiters.filter((x) => received.length >= x.count)) w.resolve();
      });
      resolve({
        received,
        waitFor: (count) => (received.length >= count ? Promise.resolve() : new Promise((r) => waiters.push({ count, resolve: r }))),
        isOpen: () => open,
        close: () => req.destroy(),
      });
    });
    req.on("error", (e) => {
      if ((e as NodeJS.ErrnoException).code !== "ECONNRESET") reject(e);
    });
  });
}

describe("dashboard server log events", () => {
  let server: DashboardServer | undefined;
  const clients: SseClient[] = [];

  afterEach(async () => {
    for (const c of clients.splice(0)) c.close();
    await server?.close();
    server = undefined;
  });

  async function boot(pipeline: ReturnType<typeof fakePipeline>): Promise<{ port: number; jobId: string }> {
    server = await startServer({
      port: 0,
      webRoot: "missing-web-root",
      resurrect: pipeline.resurrect,
      scanner: { scan: () => Promise.reject(new Error("scanner must not run")) },
    });
    return { port: server.port, jobId: await startJob(server.port) };
  }

  async function connect(port: number, jobId: string, lastEventId?: number): Promise<SseClient> {
    const client = await connectSse(port, jobId, lastEventId);
    clients.push(client);
    return client;
  }

  it("delivers a log event with its id and event name log", async () => {
    const pipeline = fakePipeline();
    const { port, jobId } = await boot(pipeline);
    const stream = await connect(port, jobId);

    pipeline.emit(log("installing"));
    await stream.waitFor(1);

    expect(stream.received[0]).toMatchObject({ id: 1, type: "log", data: { type: "log", step: "test", level: "info", message: "installing" } });
    pipeline.finish();
  });

  it("keeps the stream open after a log event and still delivers later events", async () => {
    const pipeline = fakePipeline();
    const { port, jobId } = await boot(pipeline);
    const stream = await connect(port, jobId);

    pipeline.emit(log("one"));
    await stream.waitFor(1);
    expect(stream.isOpen()).toBe(true);

    pipeline.emit(step("analyze", "running"));
    await stream.waitFor(2);
    expect(stream.received.map((e) => e.type)).toEqual(["log", "step"]);
    expect(stream.isOpen()).toBe(true);
    pipeline.finish();
  });

  it("replays the missed log and step events on reconnect with Last-Event-ID", async () => {
    const pipeline = fakePipeline();
    const { port, jobId } = await boot(pipeline);
    const first = await connect(port, jobId);
    pipeline.emit(log("one"));
    await first.waitFor(1);
    first.close();

    pipeline.emit(step("analyze", "running"));
    pipeline.emit(log("two"));
    const second = await connect(port, jobId, 1);
    await second.waitFor(2);

    expect(second.received.map((e) => [e.id, e.type])).toEqual([
      [2, "step"],
      [3, "log"],
    ]);
    pipeline.finish();
  });

  it("past the cap stores a notice, counts dropped lines in logsDropped, and still delivers step and done events", async () => {
    const pipeline = fakePipeline();
    const { port, jobId } = await boot(pipeline);
    const stream = await connect(port, jobId);
    const emitted = LOG_CAP + 100;

    pipeline.emit(step("analyze", "running"));
    for (let i = 0; i < emitted; i++) pipeline.emit(log(`line ${i}`));
    pipeline.emit(step("analyze", "succeeded"));
    pipeline.finish();
    await stream.waitFor(1 + LOG_CAP + 2);

    const logs = stream.received.filter((e) => e.type === "log");
    expect(logs).toHaveLength(LOG_CAP);
    expect(logs[LOG_CAP - 1]?.data).toMatchObject({ level: "warn", message: expect.stringContaining(String(LOG_CAP)) });
    expect(stream.received.filter((e) => e.type === "step")).toHaveLength(2);
    expect(stream.received.at(-1)?.type).toBe("done");

    const snapshot = await getJson(port, `/api/jobs/${jobId}`);
    expect(snapshot.logsDropped).toBe(emitted - (LOG_CAP - 1));
  });
});
