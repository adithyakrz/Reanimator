import { describe, expect, it } from "vitest";
import { buildStoppedReport, fromJson, MAX_STOP_DETAIL, toJson, toMarkdown } from "../../src/report/report.js";

const base = {
  package: { name: "demo", version: "1.0.0" },
  generatedAt: "2025-10-31T12:00:00.000Z",
  seed: 7,
  seedSource: "user" as const,
  casesPerProperty: 10,
  functionsTotal: 0,
  step: "analyze" as const,
  reason: "The package contains native code (a compiled Node.js addon) and can't be analyzed.",
};

describe("stop code and detail in reports", () => {
  it("parses a report written before stop codes existed", () => {
    const old = JSON.stringify({ ...buildStoppedReport(base), stoppedAt: { step: "analyze", reason: "Package not found: nope" } });
    const parsed = fromJson(old);
    expect(parsed.stoppedAt).toEqual({ step: "analyze", reason: "Package not found: nope" });
    expect(parsed.stoppedAt?.code).toBeUndefined();
    expect(toMarkdown(parsed)).not.toContain("Stop code");
    expect(toMarkdown(parsed)).not.toContain("Technical details");
  });

  it("omits code and detail when absent, so the report stays JSON-native", () => {
    const report = buildStoppedReport(base);
    expect(Object.keys(report.stoppedAt!)).toEqual(["step", "reason"]);
    expect(fromJson(toJson(report))).toEqual(report);
  });

  it("stores the code and a bounded detail, and round-trips through JSON", () => {
    const report = buildStoppedReport({ ...base, code: "native-addon", detail: "x".repeat(MAX_STOP_DETAIL + 500) });
    expect(report.stoppedAt?.code).toBe("native-addon");
    expect(Array.from(report.stoppedAt!.detail!)).toHaveLength(MAX_STOP_DETAIL);
    expect(fromJson(toJson(report))).toEqual(report);
  });

  it("writes the code and the detail as a fenced block in Markdown, with the disclaimer last", () => {
    const detail = "Error: Cannot find module './build/Release/addon.node'\n    at Module._resolveFilename (node:internal/modules/cjs/loader:1)\n```";
    const md = toMarkdown(buildStoppedReport({ ...base, code: "native-addon", detail }));
    expect(md).toContain("Stopped at step: analyze\nReason: The package contains native code");
    expect(md).toContain("Stop code: native-addon");
    expect(md).toContain("## Technical details\n\n````text\nError: Cannot find module './build/Release/addon.node'");
    expect(md).toContain("```\n````\n");
    expect(md.trimEnd().endsWith("Random testing is evidence of equivalence, not formal proof.")).toBe(true);
  });
});
