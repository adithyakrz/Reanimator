import http from "node:http";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startServer, type DashboardServer } from "../../src/server/server.js";

interface Reply {
  status: number;
  type: string | undefined;
  body: Buffer;
}

function get(port: number, requestPath: string): Promise<Reply> {
  return new Promise((resolve, reject) => {
    http
      .get({ host: "127.0.0.1", port, path: requestPath }, (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () =>
          resolve({ status: res.statusCode ?? 0, type: res.headers["content-type"], body: Buffer.concat(chunks) }),
        );
      })
      .on("error", reject);
  });
}

describe("dashboard server static assets", () => {
  let sandbox: string;
  let webRoot: string;
  let server: DashboardServer | undefined;

  const binary = (seed: number): Buffer => Buffer.from(Array.from({ length: 256 }, (_, i) => (i * seed + 7) % 256));
  const files: Record<string, { content: Buffer; type: string }> = {
    "assets/fonts/font.woff2": { content: binary(3), type: "font/woff2" },
    "assets/img/logo.png": { content: binary(5), type: "image/png" },
    "assets/img/icon.svg": { content: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), type: "image/svg+xml" },
    "assets/plates/plates.json": { content: Buffer.from('{"plates":[]}'), type: "application/json; charset=utf-8" },
  };

  beforeEach(async () => {
    sandbox = mkdtempSync(path.join(os.tmpdir(), "reanimator-static-"));
    webRoot = path.join(sandbox, "web");
    for (const [relative, { content }] of Object.entries(files)) {
      const file = path.join(webRoot, relative);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, content);
    }
    writeFileSync(path.join(webRoot, "index.html"), "<!doctype html><title>t</title>");
    writeFileSync(path.join(webRoot, "data.json"), "{}");
    writeFileSync(path.join(sandbox, "secret.json"), '{"secret":true}');
    writeFileSync(path.join(sandbox, "secret"), "secret");
    server = await startServer({
      port: 0,
      webRoot,
      resurrect: () => Promise.reject(new Error("pipeline must not run")),
      scanner: { scan: () => Promise.reject(new Error("scanner must not run")) },
    });
  });

  afterEach(async () => {
    await server?.close();
    server = undefined;
    rmSync(sandbox, { recursive: true, force: true });
  });

  for (const [relative, { content, type }] of Object.entries(files)) {
    it(`serves /${relative} byte for byte as ${type}`, async () => {
      const reply = await get(server!.port, `/${relative}`);

      expect(reply.status).toBe(200);
      expect(reply.type).toBe(type);
      expect(reply.body.equals(content)).toBe(true);
    });
  }

  it.each(["/%2e%2e/secret", "/..%5csecret", "/%2e%2e%2fsecret.json", "/assets/%zz", "/assets/%"])(
    "answers 404 for the unsafe path %s",
    async (requestPath) => {
      const reply = await get(server!.port, requestPath);

      expect(reply.status).toBe(404);
    },
  );

  it("answers 404 for a .json file outside assets", async () => {
    const reply = await get(server!.port, "/data.json");

    expect(reply.status).toBe(404);
  });
});
