// Random testing is evidence, not formal proof.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  MAX_LOG_MESSAGE,
  acquiredMessage,
  compileMessage,
  determinismMessage,
  excludedMessage,
  exportsMessage,
  oneLine,
  patchMessage,
  patchSkippedMessage,
  propertyMessage,
  stopMessage,
  testsMessage,
  verdictMessage,
} from "../../src/pipeline/log-messages.js";
import type { EntryPointResult, PropertyResult, StepName, Verdict } from "../../src/report/report.js";

const NUM_RUNS = 100;
const CONTROL = /[\u0000-\u001f\u007f\u2028\u2029]/;

const anyText = fc.string({ unit: "binary", maxLength: 600 });
const messyText = fc.oneof(
  anyText,
  fc.array(fc.constantFrom("a", "b", " ", "\n", "\r\n", "\t", "\u0000", "\u2028", "é", "😀"), {
    maxLength: 400,
  }).map((parts) => parts.join("")),
);
const word = fc.stringMatching(/^[a-z][a-z0-9_]{0,11}$/);
const count = fc.nat({ max: 100000 });
const step = fc.constantFrom<StepName>("analyze", "test", "patch", "prove");
const verdict = fc.constantFrom<Verdict>("pass", "fail", "inconclusive");

const entryPoint = fc.record({
  casesRun: count,
  mismatches: count,
  timeouts: count,
}).map(
  (e): EntryPointResult => ({
    ...e,
    result: e.mismatches + e.timeouts === 0 ? "pass" : "fail",
    mismatchDetails: [],
    timeoutDetails: [],
  }),
);

const propertyResult = fc
  .record({
    functionName: word,
    casesRun: count,
    mismatches: count,
    timeouts: count,
    result: fc.constantFrom<"pass" | "fail">("pass", "fail"),
    cjs: entryPoint,
    esm: entryPoint,
  })
  .map(
    (p): PropertyResult => ({
      name: `${p.functionName} property`,
      functionName: p.functionName,
      casesRun: p.casesRun,
      mismatches: p.mismatches,
      timeouts: p.timeouts,
      result: p.result,
      entryPoints: { cjs: p.cjs, esm: p.esm },
    }),
  );

function expectOneLine(message: string): void {
  expect(message).not.toMatch(CONTROL);
  expect(Array.from(message).length).toBeLessThanOrEqual(MAX_LOG_MESSAGE);
  expect(message).toBe(message.trim());
}

describe("Property 50: Log messages are built from real values and stay on one line", () => {
  // Feature: reanimator, Property 50: Log messages are built from real values and stay on one line
  // **Validates: Requirements 16.2, 16.3, 16.5**
  it("every builder returns one line of at most 300 characters, whatever text it is given", () => {
    fc.assert(
      fc.property(
        messyText,
        messyText,
        messyText,
        fc.array(messyText, { maxLength: 30 }),
        count,
        count,
        count,
        step,
        propertyResult,
        verdict,
        (a, b, c, names, n1, n2, n3, s, property, v) => {
          const messages = [
            oneLine(a),
            acquiredMessage(a, b),
            exportsMessage(names, "esm"),
            exportsMessage(names, "commonjs"),
            testsMessage(n1, n2, n3, n1),
            compileMessage(a, n1),
            patchMessage(n1, n2, n3),
            patchSkippedMessage(a),
            excludedMessage(a, b),
            determinismMessage(n1 + n2, n2),
            propertyMessage({ ...property, functionName: c }).message,
            verdictMessage(v, n1, n1 + n2).message,
            stopMessage(s, a),
          ];
          for (const message of messages) expectOneLine(message);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: reanimator, Property 50: Log messages are built from real values and stay on one line
  // **Validates: Requirements 16.2, 16.3, 16.5**
  it("oneLine leaves a short single-line text unchanged", () => {
    const shortLine = fc
      .stringMatching(/^[A-Za-z0-9]+( [A-Za-z0-9]+){0,10}$/)
      .filter((text) => text.length <= MAX_LOG_MESSAGE);
    fc.assert(
      fc.property(shortLine, (text) => {
        expect(oneLine(text)).toBe(text);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: reanimator, Property 50: Log messages are built from real values and stay on one line
  // **Validates: Requirements 16.2, 16.3, 16.5**
  it("messages contain the real values they were built from", () => {
    fc.assert(
      fc.property(
        word,
        fc.stringMatching(/^\d{1,2}\.\d{1,2}\.\d{1,2}$/),
        fc.array(word, { minLength: 1, maxLength: 10 }),
        count,
        count,
        count,
        step,
        word,
        (name, version, names, n1, n2, n3, s, reason) => {
          expect(acquiredMessage(name, version)).toContain(`${name}@${version}`);

          const exported = exportsMessage(names, "esm");
          expect(exported).toContain(`${names.length} exported function`);
          for (const n of names) expect(exported).toContain(n);

          const tests = testsMessage(n1, n2, n3, n1);
          for (const value of [n1, n2, n3]) expect(tests).toContain(String(value));

          const patch = patchMessage(n1, n2, n3);
          expect(patch).toContain(`${n1} files added`);
          expect(patch).toContain(`${n2} modified`);
          expect(patch).toContain(`${n3} removed`);

          expect(excludedMessage(name, reason)).toContain(name);
          expect(excludedMessage(name, reason)).toContain(reason);
          expect(patchSkippedMessage(reason)).toContain(reason);
          expect(compileMessage(reason, n1)).toContain(reason);
          expect(stopMessage(s, reason)).toContain(`${s}: ${reason}`);

          const total = n1 + n2;
          expect(determinismMessage(total, n2)).toContain(`${total - n2} of ${total} functions`);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: reanimator, Property 50: Log messages are built from real values and stay on one line
  // **Validates: Requirements 16.2, 16.3, 16.5**
  it("lists at most ten exported names and counts the rest", () => {
    fc.assert(
      fc.property(fc.uniqueArray(word, { minLength: 11, maxLength: 40 }), (names) => {
        const message = exportsMessage(names, "commonjs");
        expect(message).toContain(`${names.length} exported functions`);
        expect(message).toContain(`and ${names.length - 10} more`);
        expect(message).toContain(names[0]);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: reanimator, Property 50: Log messages are built from real values and stay on one line
  // **Validates: Requirements 16.2, 16.3, 16.5**
  it("property messages carry the per-property counts and an error level exactly for failures", () => {
    fc.assert(
      fc.property(propertyResult, (property) => {
        const { level, message } = propertyMessage(property);
        expect(level).toBe(property.result === "pass" ? "info" : "error");
        expect(message).toContain(property.functionName);
        expect(message).toContain(`${property.casesRun} case`);
        expect(message).toContain(`${property.mismatches} mismatch`);
        expect(message).toContain(`${property.timeouts} timeout`);
        const { cjs, esm } = property.entryPoints;
        expect(message).toContain(`CJS ${cjs.casesRun}/${cjs.mismatches}/${cjs.timeouts}`);
        expect(message).toContain(`ESM ${esm.casesRun}/${esm.mismatches}/${esm.timeouts}`);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: reanimator, Property 50: Log messages are built from real values and stay on one line
  // **Validates: Requirements 16.2, 16.3, 16.5**
  it("verdict messages carry the verdict and counts, with info, warn, error for pass, inconclusive, fail", () => {
    const expected: Record<Verdict, string> = { pass: "info", inconclusive: "warn", fail: "error" };
    fc.assert(
      fc.property(verdict, count, count, (v, compared, extra) => {
        const total = compared + extra;
        const { level, message } = verdictMessage(v, compared, total);
        expect(level).toBe(expected[v]);
        expect(message).toContain(`Verdict: ${v}`);
        expect(message).toContain(`${compared} of ${total}`);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
