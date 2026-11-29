import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { NoTestableExportsError, PackageNotFoundError } from "../../src/analyzer/analyzer.js";
import { NpmPackageNotFoundError } from "../../src/package/package-source.js";
import { patchStopReason } from "../../src/pipeline/pipeline.js";
import { DISCLAIMER, buildReport, buildStoppedReport } from "../../src/report/report.js";
import type { PropertyResult, StepName } from "../../src/report/report.js";
import {
  busyMessage,
  controlsDisabled,
  describeApiError,
  describeStop,
  plainTerms,
  reportView,
  STEP_LABEL,
  requestReducer,
} from "../../src/web/view-models.js";
import type { ApiFailure, RequestAction, RequestState } from "../../src/web/view-models.js";

const step = fc.constantFrom<StepName>("analyze", "test", "patch", "prove");
const pkgName = fc.stringMatching(/^(@[a-z]{1,5}\/)?[a-z][a-z0-9-]{0,8}$/);
const version = fc.stringMatching(/^\d{1,2}\.\d{1,2}\.\d{1,2}$/);
const plainReason = fc.string({ maxLength: 30 }).filter((s) => !/no testable exports|not found|already dual/i.test(s));

// Feature: reanimator, Property 40: Stop notices explain why a job stopped
// **Validates: Requirements 14.32, 14.33, 14.34, 14.35**
describe("Property 40: Stop notices explain why a job stopped", () => {
  it("names the package when it was not found", () => {
    fc.assert(
      fc.property(pkgName, fc.option(version, { nil: undefined }), plainReason, (name, v, noise) => {
        const spec = v === undefined ? name : `${name}@${v}`;
        const notice = describeStop({ step: "analyze", reason: `${noise} Not Found ${noise}` }, spec);
        expect(notice.kind).toBe("package-not-found");
        expect(notice.message).toContain(`"${name}"`);
        expect(notice.message).toContain("not found in the npm registry");
      }),
      { numRuns: 100 },
    );
  });

  it("states that no testable exports were found", () => {
    fc.assert(
      fc.property(pkgName, plainReason, (name, noise) => {
        const notice = describeStop({ step: "analyze", reason: `${noise}No testable exports${noise}` }, name);
        expect(notice.kind).toBe("no-testable-exports");
        expect(notice.message).toContain("No testable exports were found");
      }),
      { numRuns: 100 },
    );
  });

  it("begins with 'No patch applied' when the package is already dual", () => {
    fc.assert(
      fc.property(pkgName, plainReason, (name, noise) => {
        const notice = describeStop({ step: "patch", reason: `${noise} already dual ${noise}` }, name);
        expect(notice.kind).toBe("no-patch-applied");
        expect(notice.message.startsWith("No patch applied")).toBe(true);
        expect(notice.message).toContain("both");
      }),
      { numRuns: 100 },
    );
  });

  it("names the step and the reason for any other stop", () => {
    fc.assert(
      fc.property(step, plainReason, pkgName, (s, reason, name) => {
        const notice = describeStop({ step: s, reason }, name);
        expect(notice.kind).toBe("step-failed");
        expect(notice.message).toBe(`Stopped at the ${STEP_LABEL[s]} step: ${plainTerms(reason)}`);
      }),
      { numRuns: 100 },
    );
  });
});

const apiFailure: fc.Arbitrary<ApiFailure> = fc.oneof(
  fc.constant<ApiFailure>({ kind: "network" }),
  fc.record({
    kind: fc.constant("http" as const),
    status: fc.constantFrom(400, 404, 409, 413, 500, 502, 503, 418),
    message: fc.oneof(fc.string({ maxLength: 30 }), fc.constant('Unsupported package source "x": only npm is supported in this version.')),
  }),
);
const context = fc.constantFrom<"scan" | "start" | "load" | "history">("scan", "start", "load", "history");

// Feature: reanimator, Property 41: API failures map to specific messages
// **Validates: Requirements 14.23, 14.29, 14.30, 14.31**
describe("Property 41: API failures map to specific messages", () => {
  it("follows the mapping table for every failure and context", () => {
    fc.assert(
      fc.property(apiFailure, context, (failure, ctx) => {
        const notice = describeApiError(failure, ctx);
        if (failure.kind === "network") {
          expect(notice).toEqual({ kind: "unreachable", message: "The Reanimator server is unreachable." });
          return;
        }
        const { status, message } = failure;
        if (status === 409 && ctx === "start") expect(notice.kind).toBe("job-running");
        else if (status === 400 && ctx === "start" && message.includes("only npm is supported")) {
          expect(notice).toEqual({ kind: "unsupported-source", message: "Only npm packages are supported in this version." });
        } else if (status === 404 && ctx === "load") {
          expect(notice.message).toContain("Jobs are kept only until the server restarts.");
        } else if (status === 413 && ctx === "scan") expect(notice.kind).toBe("too-large");
        else if (status === 400) expect(notice).toEqual({ kind: "invalid-request", message });
        else expect(notice).toEqual({ kind: "server-error", message: `The server could not complete the request (status ${status}).` });
      }),
      { numRuns: 100 },
    );
  });
});

const requestState = fc.record({ scan: fc.boolean(), start: fc.boolean() });
const requestAction = fc.record({
  type: fc.constantFrom<"begin" | "end">("begin", "end"),
  request: fc.constantFrom<"scan" | "start">("scan", "start"),
});

// Feature: reanimator, Property 42: Controls are disabled exactly while a request is in flight
// **Validates: Requirements 14.26, 14.27, 14.28**
describe("Property 42: Controls are disabled exactly while a request is in flight", () => {
  it("disables controls iff a begun request has not ended, with the right busy message", () => {
    fc.assert(
      fc.property(fc.array(requestAction, { maxLength: 20 }), (actions: RequestAction[]) => {
        let state: RequestState = { scan: false, start: false };
        const inFlight = { scan: false, start: false };
        for (const action of actions) {
          state = requestReducer(state, action);
          inFlight[action.request] = action.type === "begin";
          expect(controlsDisabled(state)).toBe(inFlight.scan || inFlight.start);
        }
        const expected = inFlight.start ? "Starting resurrection..." : inFlight.scan ? "Scanning..." : null;
        expect(busyMessage(state)).toBe(expected);
      }),
      { numRuns: 100 },
    );
  });

  it("re-enables controls after any begin is followed by an end", () => {
    fc.assert(
      fc.property(requestState, fc.constantFrom<"scan" | "start">("scan", "start"), (state, request) => {
        const begun = requestReducer(state, { type: "begin", request });
        expect(controlsDisabled(begun)).toBe(true);
        const ended = requestReducer(begun, { type: "end", request });
        expect(ended[request]).toBe(false);
      }),
      { numRuns: 100 },
    );
  });
});

const propertyResult = fc.record({
  name: fc.string({ minLength: 1, maxLength: 6 }),
  functionName: fc.string({ minLength: 1, maxLength: 6 }),
  casesRun: fc.nat({ max: 50 }),
  mismatches: fc.nat({ max: 3 }),
  timeouts: fc.constant(0),
  result: fc.constantFrom<"pass" | "fail">("pass", "fail"),
  entryPoints: fc.constant(undefined),
}).map((p): PropertyResult => {
  const entry = {
    casesRun: p.casesRun,
    mismatches: p.mismatches,
    timeouts: 0,
    result: p.mismatches > 0 ? ("fail" as const) : ("pass" as const),
    mismatchDetails: [],
    timeoutDetails: [],
  };
  return { ...p, result: entry.result, entryPoints: { cjs: entry, esm: entry } };
});

const base = {
  package: { name: "pkg", version: "1.0.0" },
  generatedAt: "2024-01-01T00:00:00.000Z",
  seed: 1,
  seedSource: "user" as const,
  casesPerProperty: 10,
};

const builtReport = fc
  .tuple(fc.array(propertyResult, { maxLength: 4 }), fc.nat({ max: 3 }))
  .map(([properties, extra]) =>
    buildReport({
      ...base,
      functionsTotal: properties.length + extra,
      functionsCompared: properties.length,
      properties,
      excludedFunctions: [],
    }),
  );

const stoppedReport = fc
  .tuple(step, fc.string({ maxLength: 30 }))
  .map(([s, reason]) => buildStoppedReport({ ...base, functionsTotal: 0, step: s, reason }));

// Feature: reanimator, Property 43: The Report_View never overstates the verdict
// **Validates: Requirements 14.36, 14.38, 14.39**
describe("Property 43: The Report_View never overstates the verdict", () => {
  it("shows PASS only for a pass verdict with at least one function compared", () => {
    fc.assert(
      fc.property(fc.oneof(builtReport, stoppedReport), (report) => {
        const view = reportView(report, "job");
        expect(view.verdictText === "PASS").toBe(report.verdict === "pass");
        if (view.verdictText === "PASS") expect(report.functionsCompared).toBeGreaterThanOrEqual(1);
        expect(view.disclaimer).toBe(DISCLAIMER);
      }),
      { numRuns: 100 },
    );
  });

  it("shows the Stop_Notice with the Verdict and Disclaimer for a stopped report only", () => {
    fc.assert(
      fc.property(stoppedReport, builtReport, (stopped, finished) => {
        const stoppedView = reportView(stopped, "job");
        expect(stoppedView.stopNotice).not.toBeNull();
        expect(stoppedView.stopNotice?.step).toBe(stopped.stoppedAt?.step);
        expect(stoppedView.verdictText).not.toBe("PASS");
        expect(stoppedView.disclaimer).toBe(DISCLAIMER);
        expect(reportView(finished, "job").stopNotice).toBeNull();
      }),
      { numRuns: 100 },
    );
  });
});

describe("describeStop with the real pipeline reasons", () => {
  it("recognizes a package that npm does not have", () => {
    const reason = new NpmPackageNotFoundError({ name: "left-pad", version: "9.9.9" }).message;
    const notice = describeStop({ step: "analyze", reason }, "left-pad@9.9.9");
    expect(notice.kind).toBe("package-not-found");
    expect(notice.message).toContain('"left-pad"');
  });

  it("recognizes a package the analyzer cannot find", () => {
    const notice = describeStop({ step: "analyze", reason: new PackageNotFoundError("left-pad").message }, "left-pad");
    expect(notice.kind).toBe("package-not-found");
  });

  it("recognizes a package with no testable exports", () => {
    const reason = new NoTestableExportsError("left-pad").message;
    expect(describeStop({ step: "analyze", reason }, "left-pad").kind).toBe("no-testable-exports");
  });

  it("recognizes an already dual package and keeps other patch failures generic", () => {
    const dual = patchStopReason({ status: "no-patch", reason: "already-dual" });
    expect(describeStop({ step: "patch", reason: dual }, "x").kind).toBe("no-patch-applied");
    const missing = patchStopReason({ status: "failed", reason: "missing-exports", missingNames: ["a"] });
    expect(describeStop({ step: "patch", reason: missing }, "x").kind).toBe("step-failed");
  });

  it("keeps the scope of a scoped name when the version is removed", () => {
    const notice = describeStop({ step: "analyze", reason: "Package not found: @a/b" }, "@a/b@1.0.0");
    expect(notice.message).toContain('"@a/b"');
  });
});
