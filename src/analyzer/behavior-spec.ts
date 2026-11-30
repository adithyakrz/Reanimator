import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { CallStyle } from "../sandbox/sandbox.js";

export type { CallStyle };

export type TypeDescriptor =
  | { kind: "string" }
  | { kind: "number" }
  | { kind: "boolean" }
  | { kind: "null" }
  | { kind: "array"; element: TypeDescriptor }
  | { kind: "object"; properties: Record<string, TypeDescriptor> }
  | { kind: "union"; members: TypeDescriptor[] }
  | { kind: "literal"; value: string | number | boolean }
  | { kind: "unknown" };

export type Provenance = "declared" | "inferred" | "unknown";
export type ModuleFormat = "commonjs" | "esm";

export interface TypedSlot {
  type: TypeDescriptor;
  provenance: Provenance;
}

export interface ExportedFunctionSpec {
  name: string;
  moduleFormat: ModuleFormat;
  parameters: Array<{ name: string; slot: TypedSlot }>;
  returnType: TypedSlot;
  observedBehavior?: string;
  /** Decided from the original during Analyze. Specs written before it existed mean `call`. */
  callStyle?: CallStyle;
}

export function callStyleOf(fn: ExportedFunctionSpec): CallStyle {
  return fn.callStyle ?? "call";
}

export interface BehaviorSpec {
  schemaVersion: 1;
  package: { name: string; version: string };
  moduleFormat: ModuleFormat;
  functions: ExportedFunctionSpec[];
}

export const BEHAVIOR_SPEC_FILENAME = "behavior-spec.json";

export class BehaviorSpecParseError extends Error {
  constructor(message: string) {
    super(`Invalid behavior spec: ${message}`);
    this.name = "BehaviorSpecParseError";
  }
}

export function serializeBehaviorSpec(spec: BehaviorSpec): string {
  return JSON.stringify(spec, null, 2) + "\n";
}

export function parseBehaviorSpec(text: string): BehaviorSpec {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    throw new BehaviorSpecParseError(`not valid JSON (${(err as Error).message})`);
  }
  return validateSpec(raw);
}

export async function writeBehaviorSpec(spec: BehaviorSpec, outDir: string): Promise<string> {
  const file = path.join(outDir, BEHAVIOR_SPEC_FILENAME);
  await mkdir(outDir, { recursive: true });
  await writeFile(file, serializeBehaviorSpec(spec), "utf8");
  return file;
}

type Obj = Record<string, unknown>;

function fail(where: string, what: string): never {
  throw new BehaviorSpecParseError(`${where}: ${what}`);
}

function asObject(v: unknown, where: string): Obj {
  if (typeof v !== "object" || v === null || Array.isArray(v)) fail(where, "expected an object");
  return v as Obj;
}

function asString(v: unknown, where: string): string {
  if (typeof v !== "string") fail(where, "expected a string");
  return v as string;
}

function asArray(v: unknown, where: string): unknown[] {
  if (!Array.isArray(v)) fail(where, "expected an array");
  return v as unknown[];
}

function asOneOf<T extends string>(v: unknown, allowed: readonly T[], where: string): T {
  if (typeof v !== "string" || !allowed.includes(v as T)) fail(where, `expected one of ${allowed.join(", ")}`);
  return v as T;
}

function setKey(target: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
}

function validateLiteral(v: unknown, where: string): string | number | boolean {
  if (typeof v === "string" || typeof v === "boolean") return v;
  // -0 is rejected because JSON cannot represent it and it would break the round trip.
  if (typeof v === "number" && Number.isFinite(v) && !Object.is(v, -0)) return v;
  return fail(where, "expected a string, boolean, or finite number");
}

function validateType(v: unknown, where: string): TypeDescriptor {
  const o = asObject(v, where);
  const kind = asOneOf(
    o.kind,
    ["string", "number", "boolean", "null", "array", "object", "union", "literal", "unknown"] as const,
    `${where}.kind`,
  );
  switch (kind) {
    case "array":
      return { kind, element: validateType(o.element, `${where}.element`) };
    case "object":
      return { kind, properties: validateProperties(o.properties, `${where}.properties`) };
    case "union":
      return { kind, members: asArray(o.members, `${where}.members`).map((m, i) => validateType(m, `${where}.members[${i}]`)) };
    case "literal":
      return { kind, value: validateLiteral(o.value, `${where}.value`) };
    default:
      return { kind };
  }
}

function validateProperties(v: unknown, where: string): Record<string, TypeDescriptor> {
  const o = asObject(v, where);
  const out: Record<string, TypeDescriptor> = {};
  for (const key of Object.keys(o)) setKey(out, key, validateType(o[key], `${where}.${key}`));
  return out;
}

function validateSlot(v: unknown, where: string): TypedSlot {
  const o = asObject(v, where);
  return {
    type: validateType(o.type, `${where}.type`),
    provenance: asOneOf(o.provenance, ["declared", "inferred", "unknown"] as const, `${where}.provenance`),
  };
}

const FORMATS = ["commonjs", "esm"] as const;
const CALL_STYLES = ["call", "construct"] as const;

function validateFunction(v: unknown, where: string): ExportedFunctionSpec {
  const o = asObject(v, where);
  const fn: ExportedFunctionSpec = {
    name: asString(o.name, `${where}.name`),
    moduleFormat: asOneOf(o.moduleFormat, FORMATS, `${where}.moduleFormat`),
    parameters: asArray(o.parameters, `${where}.parameters`).map((p, i) => {
      const po = asObject(p, `${where}.parameters[${i}]`);
      return {
        name: asString(po.name, `${where}.parameters[${i}].name`),
        slot: validateSlot(po.slot, `${where}.parameters[${i}].slot`),
      };
    }),
    returnType: validateSlot(o.returnType, `${where}.returnType`),
  };
  if (o.observedBehavior !== undefined) fn.observedBehavior = asString(o.observedBehavior, `${where}.observedBehavior`);
  if (o.callStyle !== undefined) fn.callStyle = asOneOf(o.callStyle, CALL_STYLES, `${where}.callStyle`);
  return fn;
}

function validateSpec(raw: unknown): BehaviorSpec {
  const o = asObject(raw, "spec");
  if (o.schemaVersion !== 1) fail("spec.schemaVersion", "expected 1");
  const pkg = asObject(o.package, "spec.package");
  const functions = asArray(o.functions, "spec.functions").map((f, i) => validateFunction(f, `spec.functions[${i}]`));
  if (functions.length === 0) fail("spec.functions", "must not be empty");
  return {
    schemaVersion: 1,
    package: { name: asString(pkg.name, "spec.package.name"), version: asString(pkg.version, "spec.package.version") },
    moduleFormat: asOneOf(o.moduleFormat, FORMATS, "spec.moduleFormat"),
    functions,
  };
}
