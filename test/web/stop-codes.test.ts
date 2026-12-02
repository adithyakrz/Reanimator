import { describe, expect, it } from "vitest";
import { buildStoppedReport, type StepName, type StopCode } from "../../src/report/report.js";
import { noDeliverableMessage } from "../../src/web/revived-view.js";
import {
  describeStop,
  ESM_ONLY_MESSAGE,
  LOAD_FAILED_MESSAGE,
  NATIVE_ADDON_MESSAGE,
  STOPPED_DISCLAIMER,
  verdictBanner,
} from "../../src/web/view-models.js";

const stopped = (step: StepName, reason: string, code?: StopCode, detail?: string) =>
  buildStoppedReport({
    package: { name: "demo", version: "1.0.0" },
    generatedAt: "2024-01-01T00:00:00.000Z",
    seed: 1,
    seedSource: "user",
    casesPerProperty: 100,
    functionsTotal: 0,
    step,
    reason,
    ...(code === undefined ? {} : { code }),
    ...(detail === undefined ? {} : { detail }),
  });

describe("describeStop", () => {
  it("uses the code before the wording", () => {
    expect(describeStop({ step: "analyze", reason: "Package not found: x", code: "native-addon" }, "x").kind).toBe("native-addon");
    expect(describeStop({ step: "analyze", reason: "anything", code: "not-found" }, "left-pad@1.0.0")).toMatchObject({
      kind: "package-not-found",
      message: 'Package "left-pad" was not found in the npm registry. Check the spelling and the version.',
    });
    expect(describeStop({ step: "analyze", reason: "anything", code: "no-testable-exports" }, "x").kind).toBe("no-testable-exports");
    expect(describeStop({ step: "patch", reason: "anything", code: "already-dual" }, "x").kind).toBe("no-patch-applied");
    expect(describeStop({ step: "test", reason: "No testable exports", code: "tests-do-not-compile" }, "x").kind).toBe("step-failed");
  });

  it("falls back to the old wording match for reports without a code", () => {
    expect(describeStop({ step: "analyze", reason: "No testable exports were found in x" }, "x").kind).toBe("no-testable-exports");
    expect(describeStop({ step: "analyze", reason: "npm package not found: x@1" }, "x").kind).toBe("package-not-found");
    expect(describeStop({ step: "patch", reason: "nothing to patch (already dual)." }, "x").kind).toBe("no-patch-applied");
    expect(describeStop({ step: "analyze", reason: "something else" }, "x").kind).toBe("step-failed");
  });

  it("gives the new kinds their messages and exposes the detail only when present", () => {
    expect(describeStop({ step: "analyze", reason: "r", code: "native-addon" }, "x")).toMatchObject({ message: NATIVE_ADDON_MESSAGE, detail: null });
    expect(describeStop({ step: "analyze", reason: "r", code: "esm-only" }, "x").message).toBe("Already ESM-only, nothing to patch.");
    expect(describeStop({ step: "patch", reason: "r", code: "esm-only" }, "x").message).toBe(ESM_ONLY_MESSAGE);
    expect(describeStop({ step: "analyze", reason: "r", code: "load-failed", detail: "TypeError: x" }, "x")).toMatchObject({
      message: LOAD_FAILED_MESSAGE,
      detail: "TypeError: x",
    });
  });
});

describe("report banner for coded stops", () => {
  it("says what happened, that nothing was compared, and keeps the single disclaimer", () => {
    const native = verdictBanner(stopped("analyze", "The package contains native code (a compiled Node.js addon) and can't be analyzed.", "native-addon"));
    expect(native.text).toBe("This package contains native code and can't be analyzed. Nothing was compared.");
    expect(native.method).toBe(STOPPED_DISCLAIMER);
    const esm = verdictBanner(stopped("analyze", "The package is already ESM-only.", "esm-only"));
    expect(esm.text).toBe("Already ESM-only, nothing to patch. Nothing was compared.");
    expect(esm.meaning[0]).toBe("There is nothing to install: Reanimator does not patch packages that are already ESM-only.");
    const load = verdictBanner(stopped("analyze", "The package could not be loaded.", "load-failed", "TypeError: boom"));
    expect(load.lines).toEqual([LOAD_FAILED_MESSAGE, "Nothing was compared."]);
    expect(load.text).not.toContain("TypeError");
    for (const b of [native, load]) expect(b.verdictText).toBe("FAIL");
    expect(esm.verdictText).toBe("NO PATCH NEEDED");
    expect(esm.verdictClass).toBe("verdict-no-patch");
  });

  it("explains the native stop under What this means and Revived package", () => {
    const report = stopped("analyze", "native", "native-addon");
    expect(verdictBanner(report).meaning[0]).toMatch(/native code/);
    expect(noDeliverableMessage(report)).toBe(
      `No patched package: the run stopped at Analyze before anything was patched. ${NATIVE_ADDON_MESSAGE}`,
    );
    expect(noDeliverableMessage(stopped("analyze", "esm", "esm-only"))).toBe(
      "No patched package: the package is ESM-only; Reanimator only patches CommonJS-only packages.",
    );
  });
});
