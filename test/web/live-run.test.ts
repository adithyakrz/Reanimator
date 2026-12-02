import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { JobEvent } from "../../src/pipeline/events.js";
import type { StopCode } from "../../src/report/report.js";
import { apparatusText } from "../../src/web/svg/apparatus.js";
import {
  INTERNAL_ERROR_SENTENCE,
  elapsedMs,
  formatDuration,
  initialProgress,
  jobEnded,
  latestLogLine,
  progressFromSnapshot,
  progressReducer,
  runFailure,
  STAGE_STATE_LABEL,
  stageCardFor,
  stageCardState,
  stageDurationMs,
  stageSummary,
  stageTimings,
} from "../../src/web/view-models.js";
import type { JobSnapshot } from "../../src/server/api-types.js";

const START = "2024-01-01T00:00:00.000Z";
const at = (seconds: number): string => new Date(Date.parse(START) + seconds * 1000).toISOString();
const ms = (seconds: number): number => Date.parse(START) + seconds * 1000;

describe("formatDuration", () => {
  it.each([
    [0, "00:00"],
    [999, "00:00"],
    [65_000, "01:05"],
    [3_599_000, "59:59"],
    [3_600_000, "1:00:00"],
    [3_725_000, "1:02:05"],
    [-5_000, "00:00"],
  ])("formats %d ms as %s", (value, text) => {
    expect(formatDuration(value)).toBe(text);
  });

  it("round-trips whole seconds below an hour", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 3599 }), (seconds) => {
        const [m, s] = formatDuration(seconds * 1000).split(":").map(Number);
        expect(m! * 60 + s!).toBe(seconds);
      }),
      { numRuns: 100 },
    );
  });
});

describe("stage timings and durations", () => {
  const events: JobEvent[] = [
    { type: "step", step: "analyze", status: "running", at: at(1) },
    { type: "step", step: "analyze", status: "succeeded", at: at(4) },
    { type: "step", step: "test", status: "running", at: at(4) },
  ];

  it("reads start and end from the step events", () => {
    const timings = stageTimings(events);
    expect(timings.analyze).toEqual({ start: at(1), end: at(4) });
    expect(timings.test).toEqual({ start: at(4) });
    expect(timings.patch).toEqual({});
  });

  it("measures a running stage to now and a finished stage to its end", () => {
    const timings = stageTimings(events);
    expect(stageDurationMs("succeeded", timings.analyze, ms(100))).toBe(3000);
    expect(stageDurationMs("running", timings.test, ms(10))).toBe(6000);
    expect(stageDurationMs("pending", timings.patch, ms(10))).toBeNull();
  });

  it("returns null instead of guessing when a timestamp is missing", () => {
    expect(stageDurationMs("running", {}, ms(10))).toBeNull();
    expect(stageDurationMs("failed", { start: at(1) }, ms(10))).toBeNull();
    expect(stageDurationMs("running", { start: "not a date" }, ms(10))).toBeNull();
  });

  it("never goes negative under clock skew", () => {
    fc.assert(
      fc.property(fc.integer({ min: -100_000, max: 100_000 }), (offset) => {
        expect(stageDurationMs("running", { start: START }, Date.parse(START) + offset)).toBeGreaterThanOrEqual(0);
        expect(elapsedMs(START, [], false, Date.parse(START) + offset)).toBeGreaterThanOrEqual(0);
      }),
      { numRuns: 100 },
    );
  });
});

describe("elapsedMs", () => {
  const steps: JobEvent[] = [
    { type: "step", step: "analyze", status: "running", at: at(2) },
    { type: "log", step: "analyze", level: "info", message: "x", at: at(7) },
  ];

  it("counts from the server start to now while running", () => {
    expect(elapsedMs(START, steps, false, ms(30))).toBe(30_000);
  });

  it("stops at the last server timestamp once ended", () => {
    const ended: JobEvent[] = [...steps, { type: "error", message: "boom" }];
    expect(jobEnded(ended)).toBe(true);
    expect(elapsedMs(START, ended, true, ms(500))).toBe(7000);
  });

  it("has no value when ended without any timestamped event", () => {
    expect(elapsedMs(START, [{ type: "error", message: "boom" }], true, ms(5))).toBeNull();
  });
});

describe("stageSummary and latestLogLine", () => {
  const log = (step: "analyze" | "prove", message: string, level: "info" | "warn" | "error" = "info"): JobEvent =>
    ({ type: "log", step, level, message, at: at(1) });

  it("keeps every message of a non-Prove stage in order and nothing from other stages", () => {
    const summary = stageSummary("analyze", [log("analyze", "a"), log("prove", "p"), log("analyze", "b", "warn")]);
    expect(summary.lines.map((l) => l.message)).toEqual(["a", "b"]);
    expect(summary.notShown).toEqual([]);
  });

  it("shows determinism, verdict and stop lines for Prove and counts the rest", () => {
    const summary = stageSummary("prove", [
      log("prove", "Excluded f from the comparison: nondeterministic", "warn"),
      log("prove", "Original determinism check: 1 of 2 functions are deterministic."),
      log("prove", "g: 100 cases, 0 mismatches, 0 timeouts (CJS 50/0/0, ESM 50/0/0)."),
      log("prove", "Verdict: pass. Functions compared: 1 of 2.", "info"),
    ]);
    expect(summary.lines.map((l) => l.message)).toEqual([
      "Original determinism check: 1 of 2 functions are deterministic.",
      "Verdict: pass. Functions compared: 1 of 2.",
    ]);
    expect(summary.notShown).toEqual(["1 property line in the log", "1 excluded-function line in the log"]);
  });

  it("picks the most recent log event", () => {
    expect(latestLogLine([])).toBeNull();
    expect(latestLogLine([log("analyze", "a"), { type: "step", step: "test", status: "running", at: at(2) }, log("prove", "z")])?.message).toBe("z");
  });
});

describe("runFailure", () => {
  it("is null while nothing failed", () => {
    expect(runFailure(initialProgress(), "x")).toBeNull();
  });

  it("names the stage of a StopJob and uses the known stop message", () => {
    const state = progressReducer(initialProgress(), { type: "step", step: "analyze", status: "failed", reason: "Package nope not found", at: at(1) });
    expect(runFailure(state, "nope@1.0.0")).toMatchObject({
      step: "analyze",
      kind: "package-not-found",
      text: 'Failed at Analyze: Package "nope" was not found in the npm registry. Check the spelling and the version.',
    });
  });

  it("names the running stage for an unexpected error and falls back when none ran", () => {
    const running = progressReducer(initialProgress(), { type: "step", step: "prove", status: "running", at: at(1) });
    expect(runFailure(progressReducer(running, { type: "error", message: "boom", detail: "Error: boom\n    at x (y.js:1:1)" }), "x")).toEqual({
      step: "prove",
      kind: "error",
      tone: "fail",
      text: `Failed during Prove. ${INTERNAL_ERROR_SENTENCE}`,
      detail: "Error: boom\n    at x (y.js:1:1)",
    });
    expect(runFailure(progressReducer(initialProgress(), { type: "error", message: "boom" }), "x")).toEqual({
      step: null,
      kind: "error",
      tone: "fail",
      text: `The run failed. ${INTERNAL_ERROR_SENTENCE}`,
      detail: "boom",
    });
  });

  it("uses the stop code for native-addon, esm-only and load-failed stops and keeps the raw detail", () => {
    const failed = (code: StopCode, detail?: string) =>
      runFailure(
        progressReducer(initialProgress(), { type: "step", step: "analyze", status: "failed", reason: "any wording", code, ...(detail ? { detail } : {}), at: at(1) }),
        "x",
      );
    expect(failed("native-addon", "Error: Could not locate the bindings file.")).toEqual({
      step: "analyze",
      kind: "native-addon",
      tone: "fail",
      text: "Failed at Analyze: This package contains native code and can't be analyzed.",
      detail: "Error: Could not locate the bindings file.",
    });
    expect(failed("esm-only")).toMatchObject({
      kind: "esm-only",
      tone: "neutral",
      text: "No patch needed: the package is already ESM-only; Reanimator only patches CommonJS-only packages.",
      detail: null,
    });
    expect(failed("already-dual")).toMatchObject({ tone: "neutral", text: "No patch needed: the package already provides both CommonJS and ESM entry points." });
    expect(failed("not-found")).toMatchObject({ tone: "fail" });
    expect(failed("load-failed", "TypeError: x is not a function")).toMatchObject({
      kind: "load-failed",
      text: "Failed at Analyze: The package could not be loaded in the sandbox, so its exports could not be read.",
      detail: "TypeError: x is not a function",
    });
  });

  it("restores the same failure from a snapshot of an errored job", () => {
    const snapshot: JobSnapshot = {
      jobId: "j",
      package: "x",
      steps: { analyze: { status: "succeeded" }, test: { status: "running" }, patch: { status: "pending" }, prove: { status: "pending" } },
      startedAt: START,
      status: "error",
      verdict: null,
      error: "boom",
      logsDropped: 0,
    };
    const restored = progressFromSnapshot(snapshot);
    expect(restored.steps.test).toEqual({ status: "failed", reason: "boom" });
    expect(runFailure(restored, "x")?.text).toBe(`Failed during Test. ${INTERNAL_ERROR_SENTENCE}`);
    expect(runFailure(progressFromSnapshot({ ...snapshot, errorDetail: "Error: boom\n  at z" }), "x")?.detail).toBe("Error: boom\n  at z");
  });
});

describe("stage card text and apparatus wording", () => {
  it("maps step status to the card state label", () => {
    expect((["pending", "running", "succeeded", "failed"] as const).map(stageCardState)).toEqual(["waiting", "active", "done", "failed"]);
    expect(stageCardFor("patch", { status: "failed", reason: "r", code: "already-dual" })).toBe("settled");
    expect(stageCardFor("patch", { status: "failed", reason: "r", code: "missing-exports" })).toBe("failed");
    expect(STAGE_STATE_LABEL.settled).toBe("No patch needed");
  });

  it("capitalizes stage names in the apparatus sentences", () => {
    const running = progressReducer(initialProgress(), { type: "step", step: "patch", status: "running", at: at(1) });
    expect(apparatusText({ id: "a", state: "charging", progress: running })).toBe("Patch is running.");
    const failed = progressReducer(initialProgress(), { type: "step", step: "test", status: "failed", reason: "bad", at: at(1) });
    expect(apparatusText({ id: "a", state: "failed", progress: failed })).toBe("Stopped at Test: bad.");
  });
});
