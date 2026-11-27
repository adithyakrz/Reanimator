import type { ServerResponse } from "node:http";
import type { JobEvent } from "../pipeline/events.js";

export const KEEP_ALIVE_MS = 15_000;

export function formatEvent(id: number, event: JobEvent): string {
  return `id: ${id}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
}

export function parseLastEventId(header: string | string[] | undefined): number {
  const value = Array.isArray(header) ? header[0] : header;
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : 0;
}

export interface SseStream {
  send(id: number, event: JobEvent): void;
  end(): void;
}

export function openStream(res: ServerResponse, keepAliveMs: number = KEEP_ALIVE_MS): SseStream {
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
  });
  res.write(": connected\n\n");
  const timer = setInterval(() => res.write(": keep-alive\n\n"), keepAliveMs);
  res.on("close", () => clearInterval(timer));
  return {
    send: (id, event) => {
      res.write(formatEvent(id, event));
    },
    end: () => {
      clearInterval(timer);
      res.end();
    },
  };
}
