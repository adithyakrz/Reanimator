import { describe, expect, it } from "vitest";
import { runCli } from "../../src/cli/cli.js";
import type { JobEvent, ResurrectOptions } from "../../src/pipeline/events.js";
import type { Verdict } from "../../src/report/report.js";
import { captureIo, fakeCliDeps, fakeResurrectResult } from "../doubles/fake-cli-deps.js";

const STEP_EVENTS: JobEvent[] = [
  { type: "step", step: "analyze", status: "started", at: "2024-06-07T00:00:00.000Z" },
  { type: "step", step: "analyze", status: "completed", at: "2024-06-07T00:00:01.000Z" },
];

const LOG_EVENTS: JobEvent[] = [
  { type: "log", step: "analyze", level: "info", message: "reading package.json", at: "2024-06-07T00:00:00.500Z" },
  { type: "log", step: "analyze", level: "warn", message: "odd export", at: "2024-06-07T00:00:00.600Z" },
  { type: "log", step: "analyze", level: "error", message: "boom", at: "2024-06-07T00:00:00.700Z" },
];

function deps(verdict: Verdict, withLogs: boolean) {
  return {
    ...fakeCliDeps(),
    runResurrection: async (options: ResurrectOptions) => {
      const events = withLogs ? [STEP_EVENTS[0]!, ...LOG_EVENTS, STEP_EVENTS[1]!] : STEP_EVENTS;
      for (const e of events) options.onEvent?.(e);
      return fakeResurrectResult(verdict);
    },
  };
}

async function run(argv: string[], verdict: Verdict, withLogs: boolean) {
  const { out, err, io } = captureIo();
  const code = await runCli(argv, deps(verdict, withLogs), io);
  return { code, out: out.join(""), err: err.join("") };
}

describe("CLI resurrect ignores log events", () => {
  for (const verdict of ["pass", "inconclusive", "fail"] as const) {
    for (const flags of [[], ["--json"]]) {
      it(`${verdict} ${flags.join(" ") || "human"}: output and exit code are unchanged`, async () => {
        const argv = ["resurrect", "pkg", ...flags];
        const without = await run(argv, verdict, false);
        const withLogs = await run(argv, verdict, true);
        expect(withLogs).toEqual(without);
        for (const log of LOG_EVENTS) {
          if (log.type === "log") {
            expect(withLogs.out).not.toContain(log.message);
            expect(withLogs.err).not.toContain(log.message);
          }
        }
      });
    }
  }
});
