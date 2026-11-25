/**
 * Helpers imported by generated property tests. Pure.
 * A call outcome is either a returned value or a thrown error reduced to name and message.
 */
import { isDeepStrictEqual } from "node:util";

export type CallOutcome =
  | { kind: "value"; value: unknown }
  | { kind: "throw"; name: string; message: string };

/** Performs one call of the function under test; supplied by the caller (through the Sandbox). */
export type CallFn = (args: unknown[]) => Promise<CallOutcome>;

/** True when two outcomes are deeply equal values, or errors with the same name and message. */
export function sameOutcome(a: CallOutcome, b: CallOutcome): boolean {
  if (a.kind === "value" && b.kind === "value") return isDeepStrictEqual(a.value, b.value);
  if (a.kind === "throw" && b.kind === "throw") return a.name === b.name && a.message === b.message;
  return false;
}
