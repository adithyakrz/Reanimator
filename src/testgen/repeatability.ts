import { isDeepStrictEqual } from "node:util";

export type CallOutcome =
  | { kind: "value"; value: unknown }
  | { kind: "throw"; name: string; message: string };

export type CallFn = (args: unknown[]) => Promise<CallOutcome>;

export function sameOutcome(a: CallOutcome, b: CallOutcome): boolean {
  if (a.kind === "value" && b.kind === "value") return isDeepStrictEqual(a.value, b.value);
  if (a.kind === "throw" && b.kind === "throw") return a.name === b.name && a.message === b.message;
  return false;
}
