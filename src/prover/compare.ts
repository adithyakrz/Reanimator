/**
 * Outcome comparison and seed selection for the Prover. Both functions are pure.
 */
import { isDeepStrictEqual } from "node:util";
import type { CallOutcome } from "../sandbox/sandbox.js";
import { decode } from "../wire/codec.js";

export type Comparison = { equal: true } | { equal: false; mismatchKind: "value" | "error" | "kind" };

const EQUAL: Comparison = { equal: true };

function verdict(equal: boolean, mismatchKind: "value" | "error"): Comparison {
  return equal ? EQUAL : { equal: false, mismatchKind };
}

type Of<K extends CallOutcome["kind"]> = Extract<CallOutcome, { kind: K }>;

/**
 * Compares an original and a patched outcome. Returns, throws, crashes and load errors compare as described
 * in the design; timeouts are equal only when they have the same reason (used for flaky detection).
 * Any other pairing of kinds is a `kind` mismatch.
 */
export function compareOutcomes(original: CallOutcome, patched: CallOutcome): Comparison {
  switch (original.kind) {
    case "return":
      if (patched.kind !== "return") break;
      return verdict(isDeepStrictEqual(decode(original.value), decode(patched.value)), "value");
    case "throw": {
      if (patched.kind !== "throw") break;
      const b = patched as Of<"throw">;
      return verdict(original.name === b.name && original.message === b.message, "error");
    }
    case "timeout":
      if (patched.kind !== "timeout") break;
      return verdict(original.reason === patched.reason, "error");
    case "crash":
    case "load-error":
      if (patched.kind === original.kind) return EQUAL;
      break;
  }
  return { equal: false, mismatchKind: "kind" };
}

/** Uses the user's seed when supplied, otherwise draws an unsigned 32-bit integer from `random`. */
export function selectSeed(
  userSeed: number | undefined,
  random: () => number,
): { seed: number; source: "user" | "generated" } {
  if (userSeed !== undefined) return { seed: userSeed, source: "user" };
  return { seed: Math.floor(random() * 2 ** 32), source: "generated" };
}
