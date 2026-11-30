/**
 * Wire codec: lossless JSON-safe encoding of values crossing the sandbox boundary.
 * Never throws on encode; unrepresentable values become deterministic markers.
 */

export type Wire = null | boolean | number | string | Wire[] | { [key: string]: Wire };

export const MAX_WIRE_BYTES = 64 * 1024;

const TAG = "$t";

function tagged(tag: string, extra: Record<string, Wire> = {}): Wire {
  return { [TAG]: tag, ...extra };
}

function setKey(target: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
}

function encodeNumber(n: number): Wire {
  if (Number.isNaN(n)) return tagged("nan");
  if (n === Infinity) return tagged("inf", { s: 1 });
  if (n === -Infinity) return tagged("inf", { s: -1 });
  if (Object.is(n, -0)) return tagged("negzero");
  return n;
}

function isPlainLike(value: object): boolean {
  return Object.prototype.toString.call(value) === "[object Object]";
}

function encodeObject(value: object, ancestors: Set<object>): Wire {
  const out: Record<string, Wire> = {};
  for (const key of Object.keys(value)) {
    setKey(out, key, encodeInner((value as Record<string, unknown>)[key], ancestors));
  }
  return Object.prototype.hasOwnProperty.call(out, TAG) ? tagged("obj", { v: out }) : out;
}

function encodeArray(value: unknown[], ancestors: Set<object>): Wire {
  const out: Wire[] = [];
  for (let i = 0; i < value.length; i++) out.push(encodeInner(value[i], ancestors));
  return out;
}

function encodeInner(value: unknown, ancestors: Set<object>): Wire {
  switch (typeof value) {
    case "undefined":
      return tagged("undefined");
    case "boolean":
    case "string":
      return value;
    case "number":
      return encodeNumber(value);
    case "bigint":
      return tagged("bigint", { v: value.toString() });
    case "function":
    case "symbol":
      return tagged("unserializable", { type: typeof value });
  }
  if (value === null) return null;
  const obj = value as object;
  if (ancestors.has(obj)) return tagged("unserializable", { type: "cycle" });
  if (!Array.isArray(obj) && !isPlainLike(obj)) {
    return tagged("unserializable", { type: Object.prototype.toString.call(obj).slice(8, -1) });
  }
  ancestors.add(obj);
  try {
    return Array.isArray(obj) ? encodeArray(obj, ancestors) : encodeObject(obj, ancestors);
  } finally {
    ancestors.delete(obj);
  }
}

export function encode(value: unknown): Wire {
  let wire: Wire;
  try {
    wire = encodeInner(value, new Set());
  } catch {
    return tagged("unserializable", { type: "error" });
  }
  const bytes = Buffer.byteLength(JSON.stringify(wire), "utf8");
  return bytes > MAX_WIRE_BYTES ? tagged("oversize", { bytes }) : wire;
}

function constructorName(instance: object): string {
  try {
    const name = (Object.getPrototypeOf(instance) as { constructor?: { name?: unknown } } | null)?.constructor?.name;
    return typeof name === "string" ? name : "";
  } catch {
    return "";
  }
}

function readOwnEnumerable(instance: object, ancestors: Set<object>): Record<string, Wire> {
  const out: Record<string, Wire> = {};
  for (const key of Object.keys(instance)) {
    let value: unknown;
    try {
      value = (instance as Record<string, unknown>)[key];
    } catch {
      setKey(out, key, tagged("unserializable", { type: "getter-error" }));
      continue;
    }
    setKey(out, key, encodeInner(value, ancestors));
  }
  return out;
}

/**
 * Encodes an object made by `new` as its constructor name plus its own enumerable string-keyed properties,
 * so constructed results compare by shape instead of identity.
 */
export function encodeInstance(instance: object): Wire {
  let wire: Wire;
  try {
    const props = readOwnEnumerable(instance, new Set([instance]));
    const v = Object.prototype.hasOwnProperty.call(props, TAG) ? tagged("obj", { v: props }) : props;
    wire = tagged("instance", { ctor: constructorName(instance), v });
  } catch {
    return tagged("unserializable", { type: "error" });
  }
  const bytes = Buffer.byteLength(JSON.stringify(wire), "utf8");
  return bytes > MAX_WIRE_BYTES ? tagged("oversize", { bytes }) : wire;
}

function decodeTagged(obj: { [key: string]: Wire }): unknown {
  switch (obj[TAG]) {
    case "undefined":
      return undefined;
    case "nan":
      return NaN;
    case "inf":
      return obj.s === -1 ? -Infinity : Infinity;
    case "negzero":
      return -0;
    case "bigint":
      return BigInt(obj.v as string);
    case "obj":
      return decodeProps(obj.v as { [key: string]: Wire });
    default:
      // instance, unserializable and oversize markers stay as their wire form so equal markers compare equal.
      return obj;
  }
}

function decodeProps(obj: { [key: string]: Wire }): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(obj)) setKey(out, key, decode(obj[key]));
  return out;
}

export function decode(wire: Wire): unknown {
  if (wire === null || typeof wire !== "object") return wire;
  if (Array.isArray(wire)) return wire.map(decode);
  if (typeof wire[TAG] === "string") return decodeTagged(wire);
  return decodeProps(wire);
}
