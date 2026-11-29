/**
 * Local Dashboard server: serves the web assets and exposes the scanner and the resurrection pipeline over HTTP and SSE.
 */
import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import type { BehaviorSpec } from "../analyzer/behavior-spec.js";
import { parsePackageSpec, UnsupportedSourceError } from "../pipeline/pipeline.js";
import { toJson, toMarkdown } from "../report/report.js";
import type { Scanner } from "../scanner/scanner.js";
import { createJobRunner, type ArtifactKind, type Job, type JobRunner, type Resurrect } from "./jobs.js";
import { openStream, parseLastEventId } from "./sse.js";
import { cacheControlFor, PAGE_TYPES, resolveAsset } from "./static.js";

export interface DashboardServer {
  port: number;
  close(): Promise<void>;
}

export interface ServerOptions {
  port: number;
  scanner: Scanner;
  resurrect: Resurrect;
  webRoot: string;
  outDir?: string;
  keepAliveMs?: number;
}

const HOST = "127.0.0.1";
const MAX_BODY_BYTES = 5 * 1024 * 1024;
const BEHAVIOR_SPEC_FILE = "behavior-spec.json";
const DEFAULT_OUT_DIR = "reanimator-out";
const PLACEHOLDER_HTML =
  "<!doctype html><html><head><meta charset=\"utf-8\"><title>Reanimator</title></head><body><h1>Reanimator</h1><p>The Dashboard assets were not found.</p></body></html>";

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

function sendText(res: ServerResponse, status: number, type: string, body: string, extra: Record<string, string> = {}): void {
  res.writeHead(status, { "Content-Type": type, ...extra });
  res.end(body);
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, "Request body is too large.");
    chunks.push(chunk as Buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "Request body must be valid JSON.");
  }
}

const asObject = (value: unknown): Record<string, unknown> => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new HttpError(400, "Request body must be a JSON object.");
  }
  return value as Record<string, unknown>;
};

function optionalPositiveInt(value: unknown, field: string, min: number): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isInteger(value) || value < min) {
    throw new HttpError(400, `"${field}" must be an integer of at least ${min}.`);
  }
  return value;
}

async function handleScan(req: IncomingMessage, res: ServerResponse, opts: ServerOptions): Promise<void> {
  const body = asObject(await readBody(req));
  if (typeof body.filename !== "string" || typeof body.content !== "string") {
    throw new HttpError(400, '"filename" and "content" must be strings.');
  }
  const thresholdDays = optionalPositiveInt(body.thresholdDays, "thresholdDays", 1);
  try {
    const result = await opts.scanner.scan(
      { kind: "content", filename: body.filename, content: body.content },
      thresholdDays === undefined ? {} : { stalenessThresholdDays: thresholdDays },
    );
    sendJson(res, 200, result);
  } catch (e) {
    throw new HttpError(400, e instanceof Error ? e.message : String(e));
  }
}

export function parseJobRequest(body: Record<string, unknown>): { packageSpec: string; seed?: number; runs?: number } {
  if (typeof body.package !== "string") throw new HttpError(400, '"package" must be a string.');
  try {
    parsePackageSpec(body.package);
  } catch (e) {
    if (e instanceof UnsupportedSourceError) throw new HttpError(400, e.message);
    throw e;
  }
  const seed = body.seed;
  if (seed !== undefined && (typeof seed !== "number" || !Number.isInteger(seed))) {
    throw new HttpError(400, '"seed" must be an integer.');
  }
  const runs = optionalPositiveInt(body.runs, "runs", 1);
  return {
    packageSpec: body.package,
    ...(seed === undefined ? {} : { seed }),
    ...(runs === undefined ? {} : { runs }),
  };
}

async function handleStartJob(req: IncomingMessage, res: ServerResponse, opts: ServerOptions, jobs: JobRunner): Promise<void> {
  const { packageSpec, ...rest } = parseJobRequest(asObject(await readBody(req)));
  const job = jobs.start(packageSpec, { outDir: opts.outDir ?? DEFAULT_OUT_DIR, ...rest });
  if (job === null) throw new HttpError(409, "A job is already running.");
  sendJson(res, 202, { jobId: job.id });
}

function streamEvents(req: IncomingMessage, res: ServerResponse, job: Job, keepAliveMs: number | undefined): void {
  const stream = openStream(res, keepAliveMs);
  const after = parseLastEventId(req.headers["last-event-id"]);
  let lastSent = after;
  const deliver = (id: number): void => {
    if (id <= lastSent) return;
    lastSent = id;
    const event = job.events[id - 1];
    if (event === undefined) return;
    stream.send(id, event);
    if (event.type === "done" || event.type === "error") stream.end();
  };
  const unsubscribe = job.subscribe((id) => deliver(id));
  res.on("close", unsubscribe);
  for (let id = after + 1; id <= job.events.length; id++) deliver(id);
}

function sendReport(res: ServerResponse, job: Job, jobs: JobRunner, format: string): void {
  const report = jobs.report(job.id);
  if (report === undefined) throw new HttpError(404, "The report is not available yet.");
  const json = format === "json";
  sendText(
    res,
    200,
    json ? "application/json; charset=utf-8" : "text/markdown; charset=utf-8",
    json ? toJson(report) : toMarkdown(report),
    { "Content-Disposition": `attachment; filename="equivalence-report.${json ? "json" : "md"}"` },
  );
}

async function handleJobRoute(req: IncomingMessage, res: ServerResponse, segments: string[], opts: ServerOptions, jobs: JobRunner): Promise<void> {
  const job = jobs.get(segments[0] ?? "");
  if (job === undefined) throw new HttpError(404, "Unknown job.");
  const [, leaf, extra] = segments;
  if (leaf === undefined) return sendJson(res, 200, job.snapshot());
  if (leaf === "events" && extra === undefined) return streamEvents(req, res, job, opts.keepAliveMs);
  if (leaf === "behavior-spec" && extra === undefined) return sendBehaviorSpec(res, job);
  const download = /^report\.(json|md)$/.exec(leaf);
  if (download && extra === undefined) return sendReport(res, job, jobs, download[1] as string);
  const artifact = ARTIFACT_ROUTES.get(leaf);
  if (artifact !== undefined && extra === undefined) return sendArtifact(res, job, artifact);
  throw new HttpError(404, "Not found.");
}

const ARTIFACT_ROUTES = new Map<string, { kind: ArtifactKind; type: string }>([
  ["package.tgz", { kind: "tarball", type: "application/gzip" }],
  ["patch.diff", { kind: "diff", type: "text/x-diff; charset=utf-8" }],
]);

// Only the path the pipeline recorded is opened; nothing from the URL reaches the filesystem.
async function sendArtifact(res: ServerResponse, job: Job, route: { kind: ArtifactKind; type: string }): Promise<void> {
  const found = job.artifact(route.kind);
  if (!found.ok) throw new HttpError(404, found.reason);
  let size: number;
  try {
    size = (await stat(found.file.path)).size;
  } catch {
    throw new HttpError(404, `The file ${found.file.file} is missing from the job folder.`);
  }
  res.writeHead(200, {
    "Content-Type": route.type,
    "Content-Length": size,
    "Content-Disposition": `attachment; filename="${found.file.file}"`,
    "X-Content-Type-Options": "nosniff",
  });
  const stream = createReadStream(found.file.path);
  stream.on("error", () => res.destroy());
  stream.pipe(res);
}

async function sendBehaviorSpec(res: ServerResponse, job: Job): Promise<void> {
  const done = job.events.find((e) => e.type === "done");
  if (done?.type !== "done") throw new HttpError(404, "The behavior spec is not available yet.");
  let spec: BehaviorSpec;
  try {
    spec = JSON.parse(await readFile(path.join(path.dirname(done.reportPaths.json), BEHAVIOR_SPEC_FILE), "utf8")) as BehaviorSpec;
  } catch {
    throw new HttpError(404, "The behavior spec is not available yet.");
  }
  sendJson(res, 200, {
    functions: spec.functions.map((f) => ({ name: f.name, parameterCount: f.parameters.length, moduleFormat: f.moduleFormat })),
  });
}

async function serveStatic(res: ServerResponse, webRoot: string, pathname: string): Promise<void> {
  const asset = resolveAsset(webRoot, pathname);
  if (asset === null) throw new HttpError(404, "Not found.");
  let body: Buffer;
  try {
    body = await readFile(asset.file);
  } catch {
    if (pathname === "/") return sendText(res, 200, PAGE_TYPES[".html"] as string, PLACEHOLDER_HTML);
    throw new HttpError(404, "Not found.");
  }
  res.writeHead(200, {
    "Content-Type": asset.type,
    "Content-Length": body.length,
    "Cache-Control": cacheControlFor(asset.file),
    "X-Content-Type-Options": "nosniff",
  });
  res.end(body);
}

async function route(req: IncomingMessage, res: ServerResponse, opts: ServerOptions, jobs: JobRunner): Promise<void> {
  const { pathname } = new URL(req.url ?? "/", `http://${HOST}`);
  const method = req.method ?? "GET";
  if (method === "GET" && pathname === "/api/health") return sendJson(res, 200, { status: "ok" });
  if (method === "POST" && pathname === "/api/scan") return handleScan(req, res, opts);
  if (method === "GET" && pathname === "/api/jobs") return sendJson(res, 200, jobs.list());
  if (method === "POST" && pathname === "/api/jobs") return handleStartJob(req, res, opts, jobs);
  if (method === "GET" && pathname.startsWith("/api/jobs/")) {
    return handleJobRoute(req, res, pathname.slice("/api/jobs/".length).split("/"), opts, jobs);
  }
  if (method === "GET" && !pathname.startsWith("/api/")) return serveStatic(res, opts.webRoot, pathname);
  throw new HttpError(pathname.startsWith("/api/") && method !== "GET" && method !== "POST" ? 405 : 404, "Not found.");
}

function handleRequest(opts: ServerOptions, jobs: JobRunner): http.RequestListener {
  return (req, res) => {
    route(req, res, opts, jobs).catch((e: unknown) => {
      if (res.headersSent) return void res.end();
      const status = e instanceof HttpError ? e.status : 500;
      sendJson(res, status, { error: e instanceof HttpError ? e.message : "Internal server error." });
    });
  };
}

export function startServer(opts: ServerOptions): Promise<DashboardServer> {
  const server = http.createServer(handleRequest(opts, createJobRunner(opts.resurrect)));
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(opts.port, HOST, () => {
      server.off("error", reject);
      resolve({
        port: (server.address() as AddressInfo).port,
        close: () =>
          new Promise<void>((done, fail) => {
            server.close((err) => (err ? fail(err) : done()));
            server.closeAllConnections();
          }),
      });
    });
  });
}
