// Feature: reanimator, Property 31: Only npm package sources are accepted
// Random testing is evidence, not formal proof.
import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import {
  formatPackageSpec,
  parsePackageSpec,
  UnsupportedSourceError,
} from "../../src/package/package-source";

const alnum = "abcdefghijklmnopqrstuvwxyz0123456789".split("");
const rest = [...alnum, ".", "-", "_"];

const nameSegment = fc
  .tuple(fc.constantFrom(...alnum), fc.array(fc.constantFrom(...rest), { maxLength: 10 }))
  .map(([first, tail]) => first + tail.join(""));

const npmName = fc.oneof(
  nameSegment,
  fc.tuple(nameSegment, nameSegment).map(([scope, n]) => `@${scope}/${n}`),
);

const version = fc.oneof(
  fc.tuple(fc.nat(99), fc.nat(99), fc.nat(99)).map(([a, b, c]) => `${a}.${b}.${c}`),
  fc.tuple(fc.constantFrom("^", "~", ">=", "<"), fc.nat(99), fc.nat(99)).map(([p, a, b]) => `${p}${a}.${b}.0`),
  fc.constantFrom("latest", "next", "*", "1.x", "1.0.0-beta.1"),
);

const npmSpec = fc.oneof(
  npmName.map((name) => ({ name })),
  fc.tuple(npmName, version).map(([name, v]) => ({ name, version: v })),
);

const scheme = fc.constantFrom(
  "git:",
  "git+https://",
  "git+ssh://",
  "github:",
  "gitlab:",
  "bitbucket:",
  "file:",
  "link:",
  "http://",
  "https://",
  "ftp://",
  "ssh://",
  "workspace:",
);
const nonNpm = fc
  .tuple(scheme, fc.stringMatching(/^[a-z0-9][a-z0-9./@-]{0,20}$/))
  .map(([s, body]) => s + body);

describe("Property 31: Only npm package sources are accepted", () => {
  it("non-npm sources throw UnsupportedSourceError stating only npm is supported", () => {
    fc.assert(
      fc.property(nonNpm, (input) => {
        let thrown: unknown;
        try {
          parsePackageSpec(input);
        } catch (e) {
          thrown = e;
        }
        expect(thrown).toBeInstanceOf(UnsupportedSourceError);
        expect((thrown as Error).message).toMatch(/only npm is supported/);
      }),
      { numRuns: 100 },
    );
  });

  it("valid npm specs parse and round-trip through formatPackageSpec", () => {
    fc.assert(
      fc.property(npmSpec, (spec) => {
        const text = formatPackageSpec(spec);
        expect(parsePackageSpec(text)).toEqual(spec);
        expect(formatPackageSpec(parsePackageSpec(text))).toBe(text);
      }),
      { numRuns: 100 },
    );
  });
});
