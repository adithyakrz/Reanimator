import { describe, expect, it } from "vitest";
import { compareOutcomes } from "../../src/prover/compare.js";
import { decode, encodeInstance, MAX_WIRE_BYTES, type Wire } from "../../src/wire/codec.js";

function Ctor(this: { a: unknown }, a: unknown) {
  this.a = a;
}
const make = (a: unknown): object => new (Ctor as unknown as new (a: unknown) => object)(a);

describe("encodeInstance", () => {
  it("encodes the constructor name and own enumerable properties, and decode keeps the tag", () => {
    const wire = encodeInstance(make(1));
    expect(wire).toEqual({ $t: "instance", ctor: "Ctor", v: { a: 1 } });
    expect(decode(wire)).toEqual(wire);
    expect(JSON.parse(JSON.stringify(wire))).toEqual(wire);
  });

  it("makes two separately constructed equal instances compare equal and different ones differ", () => {
    const ret = (value: Wire) => ({ kind: "return" as const, value });
    expect(compareOutcomes(ret(encodeInstance(make(1))), ret(encodeInstance(make(1)))).equal).toBe(true);
    expect(compareOutcomes(ret(encodeInstance(make(1))), ret(encodeInstance(make(2)))).equal).toBe(false);
    class Other {
      a = 1;
    }
    expect(compareOutcomes(ret(encodeInstance(make(1))), ret(encodeInstance(new Other()))).equal).toBe(false);
  });

  it("encodes a plain object returned from new as ctor Object", () => {
    expect(encodeInstance({ x: 1 })).toEqual({ $t: "instance", ctor: "Object", v: { x: 1 } });
    expect(encodeInstance(Object.create(null))).toEqual({ $t: "instance", ctor: "", v: {} });
  });

  it("marks a reference back to the instance as a cycle", () => {
    const self = make(1) as Record<string, unknown>;
    self.self = self;
    self.nested = { back: self };
    expect(encodeInstance(self)).toEqual({
      $t: "instance",
      ctor: "Ctor",
      v: {
        a: 1,
        self: { $t: "unserializable", type: "cycle" },
        nested: { back: { $t: "unserializable", type: "cycle" } },
      },
    });
  });

  it("records a throwing getter as a marker and keeps the other properties", () => {
    const obj = make("ok");
    Object.defineProperty(obj, "bad", {
      enumerable: true,
      get() {
        throw new Error("no");
      },
    });
    expect(encodeInstance(obj)).toEqual({
      $t: "instance",
      ctor: "Ctor",
      v: { a: "ok", bad: { $t: "unserializable", type: "getter-error" } },
    });
  });

  it("wraps own properties that contain the tag key and reports oversize values", () => {
    const tagged = make(1) as Record<string, unknown>;
    tagged.$t = "x";
    expect(encodeInstance(tagged)).toEqual({ $t: "instance", ctor: "Ctor", v: { $t: "obj", v: { a: 1, $t: "x" } } });
    const big = encodeInstance(make("y".repeat(MAX_WIRE_BYTES)));
    expect(big).toMatchObject({ $t: "oversize" });
  });

  it("never throws when the instance itself refuses to list its keys", () => {
    const hostile = new Proxy(
      {},
      {
        ownKeys() {
          throw new Error("no keys");
        },
      },
    );
    expect(encodeInstance(hostile)).toEqual({ $t: "unserializable", type: "error" });
  });
});
