import { EventEmitter } from "node:events";
import type { ChildProcess } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IPC_DRAIN_FALLBACK_MS, watchClose } from "../../src/sandbox/sandbox.js";

// Regression for request@2.88.2 `del` case 47: a busy host saw the child's exit, gave up 200 ms later and recorded
// the case as a crash with exit code 0, although the child had sent every result before exiting.
describe("watchClose waits for the IPC channel to drain", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const child = (connected = true): ChildProcess => Object.assign(new EventEmitter(), { connected }) as unknown as ChildProcess;
  const state = (p: Promise<unknown>) => {
    let settled = false;
    void p.then(() => (settled = true));
    return () => settled;
  };

  it("does not resolve on exit alone, however long the host was busy", async () => {
    const c = child();
    const settled = state(watchClose(c));
    c.emit("exit", 0, null);
    await vi.advanceTimersByTimeAsync(IPC_DRAIN_FALLBACK_MS - 1);
    expect(settled()).toBe(false);
  });

  it("resolves with the exit code once the channel has disconnected", async () => {
    const c = child();
    const closed = watchClose(c);
    c.emit("exit", 0, null);
    c.emit("disconnect");
    await expect(closed).resolves.toEqual({ code: 0, signal: null });
  });

  it("resolves when the channel disconnects before the exit event", async () => {
    const c = child();
    const closed = watchClose(c);
    c.emit("disconnect");
    c.emit("exit", null, "SIGKILL");
    await expect(closed).resolves.toEqual({ code: null, signal: "SIGKILL" });
  });

  it("still resolves when the channel never disconnects, after the fallback", async () => {
    const c = child();
    const settled = state(watchClose(c));
    c.emit("exit", 1, null);
    await vi.advanceTimersByTimeAsync(IPC_DRAIN_FALLBACK_MS + 50);
    expect(settled()).toBe(true);
  });

  it("keeps waiting past the fallback while results are still arriving after exit", async () => {
    const c = child();
    const settled = state(watchClose(c));
    c.emit("exit", 0, null);
    for (let i = 0; i < 4; i++) {
      await vi.advanceTimersByTimeAsync(IPC_DRAIN_FALLBACK_MS - 100);
      c.emit("message", { type: "done", i });
    }
    expect(settled()).toBe(false);
    c.emit("disconnect");
    await vi.advanceTimersByTimeAsync(0);
    expect(settled()).toBe(true);
  });

  it("keeps the short grace after exit for a child without an IPC channel, such as npm", async () => {
    const c = child(false);
    const settled = state(watchClose(c));
    c.emit("exit", 0, null);
    await vi.advanceTimersByTimeAsync(250);
    expect(settled()).toBe(true);
  });

  it("resolves on close", async () => {
    const c = child();
    const closed = watchClose(c);
    c.emit("exit", 0, null);
    c.emit("close");
    await expect(closed).resolves.toEqual({ code: 0, signal: null });
  });
});
