import { describe, expect, it } from "vitest";
import { encodeInstance, type Wire } from "../../src/wire/codec.js";
import { MAX_VALUE_LENGTH, SHORTENED_MARKER, formatOutcome, formatWire, propertyDetails } from "../../src/web/view-models.js";
import type { PropertyResult } from "../../src/report/report.js";

function instanceOf(ctor: string, v: { [key: string]: Wire }): Wire {
  return { $t: "instance", ctor, v };
}

describe("formatting instance wire values", () => {
  it("shows the constructor name and primitive properties in stored order", () => {
    class Point {
      y = 2;
      x = "one";
      flag = true;
      none = null;
    }
    expect(formatWire(encodeInstance(new Point()))).toBe('Point { y: 2, x: "one", flag: true, none: null }');
  });

  it("formats nested objects, arrays and tagged values with the same formatter", () => {
    const wire = instanceOf("Box", { items: [1, { $t: "undefined" }], meta: { a: { $t: "nan" } } });
    expect(formatWire(wire)).toBe('Box { items: [1, undefined], meta: {"a": NaN} }');
  });

  it("formats a nested instance recursively", () => {
    const wire = instanceOf("Outer", { inner: instanceOf("Inner", { n: 1 }), list: [instanceOf("Leaf", {})] });
    expect(formatWire(wire)).toBe("Outer { inner: Inner { n: 1 }, list: [Leaf {}] }");
  });

  it("omits the prefix when the constructor name is empty", () => {
    expect(formatWire(instanceOf("", { a: 1 }))).toBe("{ a: 1 }");
    expect(formatWire(instanceOf("Object", { a: 1 }))).toBe("Object { a: 1 }");
  });

  it("quotes property names that are not identifiers and unwraps the $t escape", () => {
    const wire = instanceOf("Odd", { $t: "obj", v: { $t: "mine", "a-b": 1 } } as unknown as { [key: string]: Wire });
    expect(formatWire(wire)).toBe('Odd { $t: "mine", "a-b": 1 }');
  });

  it("shortens the whole string with the usual marker", () => {
    const wire = instanceOf("Long", { text: "x".repeat(MAX_VALUE_LENGTH * 2) });
    const full = `Long { text: "${"x".repeat(MAX_VALUE_LENGTH * 2)}" }`;
    expect(formatWire(wire)).toBe(full.slice(0, MAX_VALUE_LENGTH) + SHORTENED_MARKER);
    expect(formatWire(wire, full.length)).toBe(full);
    expect(formatOutcome({ kind: "return", value: wire })).toBe(`return ${full}`.slice(0, MAX_VALUE_LENGTH) + SHORTENED_MARKER);
  });

  it("shows getter-error and cycle markers as elsewhere", () => {
    const obj: Record<string, unknown> = { ok: 1 };
    Object.defineProperty(obj, "bad", {
      enumerable: true,
      get() {
        throw new Error("no");
      },
    });
    obj.self = obj;
    expect(formatWire(encodeInstance(obj))).toBe(
      "Object { ok: 1, bad: [unserializable getter-error], self: [unserializable cycle] }",
    );
  });

  it("renders instances in mismatch rows", () => {
    const record = {
      functionName: "Make",
      entryPoint: "esm" as const,
      caseIndex: 0,
      input: [instanceOf("Arg", { a: 1 })],
      originalResult: { kind: "return" as const, value: instanceOf("Make", { a: 1 }) },
      patchedResult: { kind: "return" as const, value: instanceOf("Make", { a: 2 }) },
    };
    const entry = (mismatchDetails: (typeof record)[]) => ({
      result: mismatchDetails.length ? "fail" : "pass",
      casesRun: 1,
      mismatches: mismatchDetails.length,
      timeouts: 0,
      mismatchDetails,
      timeoutDetails: [],
    });
    const property = {
      name: "Make",
      functionName: "Make",
      casesRun: 1,
      mismatches: 1,
      timeouts: 0,
      entryPoints: { cjs: entry([]), esm: entry([record]) },
    } as unknown as PropertyResult;
    const row = propertyDetails(property)!.mismatches[0]!;
    expect(row.input).toBe("Arg { a: 1 }");
    expect(row.originalResult).toBe("return Make { a: 1 }");
    expect(row.patchedResult).toBe("return Make { a: 2 }");
  });
});
