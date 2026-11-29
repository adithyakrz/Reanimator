import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { parsePlates } from "../../src/web/view-models.js";

const SLOTS = ["analyze", "test", "patch", "prove", "apparatus"] as const;
const SOURCES = ["Wellcome Collection", "Biodiversity Heritage Library"] as const;
const HOSTS = ["wellcomecollection.org", "biodiversitylibrary.org"];
const word = fc.stringMatching(/^[A-Za-z0-9]{1,10}$/);
const nonEmpty = fc.stringMatching(/^[A-Za-z][A-Za-z0-9 ]{0,15}$/);
const validFile = fc
  .tuple(word, fc.constantFrom("svg", "png", "jpg", "webp"))
  .map(([name, ext]) => `plates/${name}.${ext}`);
const validUrl = fc
  .tuple(fc.constantFrom(...HOSTS), fc.option(word, { nil: undefined }), word)
  .map(([host, sub, path]) => `https://${sub ? `${sub}.` : ""}${host}/works/${path}`);
const validEntry = fc.record({
  id: word,
  slot: fc.constantFrom(...SLOTS),
  file: validFile,
  title: nonEmpty,
  alt: nonEmpty,
  source: fc.constantFrom(...SOURCES),
  sourceUrl: validUrl,
  creator: nonEmpty,
  rights: nonEmpty,
  attribution: nonEmpty,
});
type Entry = Record<string, unknown>;
const manifest = (plates: unknown[]): string => JSON.stringify({ schemaVersion: 1, plates });

const badFile = fc.oneof(
  word.map((n) => `plates/../${n}.png`),
  word.map((n) => `plates\\${n}.png`),
  word.map((n) => `https://example.com/plates/${n}.png`),
  word.map((n) => `plates/${n}.gif`),
  word.map((n) => `/plates/${n}.png`),
);
const badUrl = fc.oneof(
  word.map((p) => `http://wellcomecollection.org/works/${p}`),
  word.map((p) => `https://evil-wellcomecollection.org/works/${p}`),
  word.map((p) => `https://wellcomecollection.org.evil.com/${p}`),
  word.map((p) => `https://example.com/${p}`),
  word,
);
const blank = fc.constantFrom<unknown>("", "   ", undefined, null, 5);

describe("Plate manifest", () => {
  // Feature: reanimator, Property 59: Plate manifests are validated and never break the Dashboard
  // **Validates: Requirements 15.38, 15.39, 15.40**
  it("never throws for any text", () => {
    fc.assert(
      fc.property(fc.oneof(fc.string(), fc.json(), fc.constant("")), (text) => {
        expect(Array.isArray(parsePlates(text))).toBe(true);
      }),
      { numRuns: 200 },
    );
  });

  // Feature: reanimator, Property 59: Plate manifests are validated and never break the Dashboard
  // **Validates: Requirements 15.38, 15.39, 15.40**
  it("returns the first valid plate per slot with its fields unchanged", () => {
    fc.assert(
      fc.property(fc.array(validEntry, { maxLength: 12 }), (entries) => {
        const plates = parsePlates(manifest(entries));
        const slots = plates.map((p) => p.slot);
        expect(new Set(slots).size).toBe(slots.length);
        expect(new Set(slots)).toEqual(new Set(entries.map((e) => e.slot)));
        for (const plate of plates) {
          const first = entries.find((e) => e.slot === plate.slot);
          expect(plate).toEqual(first);
          expect(SOURCES).toContain(plate.source);
          const host = new URL(plate.sourceUrl).hostname;
          expect(HOSTS.some((h) => host === h || host.endsWith(`.${h}`))).toBe(true);
        }
      }),
      { numRuns: 100 },
    );
  });

  // Feature: reanimator, Property 59: Plate manifests are validated and never break the Dashboard
  // **Validates: Requirements 15.38, 15.39, 15.40**
  it("drops an entry with an unsafe file, a bad source, a bad URL, or a missing attribution, rights or alt", () => {
    const corruption: fc.Arbitrary<Partial<Entry>> = fc.oneof(
      badFile.map((file) => ({ file })),
      badUrl.map((sourceUrl) => ({ sourceUrl })),
      nonEmpty.map((source) => ({ source: `${source}!` })),
      nonEmpty.map((slot) => ({ slot: `${slot}!` })),
      blank.map((attribution) => ({ attribution })),
      blank.map((rights) => ({ rights })),
      blank.map((alt) => ({ alt })),
    );
    fc.assert(
      fc.property(validEntry, corruption, (entry, change) => {
        const broken: Entry = { ...entry, ...change };
        for (const key of Object.keys(change)) if (broken[key] === undefined) delete broken[key];
        expect(parsePlates(manifest([broken]))).toEqual([]);
        expect(parsePlates(manifest([broken, entry]))).toEqual([entry]);
      }),
      { numRuns: 200 },
    );
  });

  // Feature: reanimator, Property 59: Plate manifests are validated and never break the Dashboard
  // **Validates: Requirements 15.38, 15.39, 15.40**
  it("gives an empty list for a missing, non-JSON, wrong-shape or empty manifest", () => {
    const wrongShape = fc.oneof(
      fc.constant(""),
      fc.constant("not json {"),
      fc.constant("null"),
      fc.constant("[]"),
      fc.constant(JSON.stringify({ schemaVersion: 1 })),
      fc.constant(JSON.stringify({ schemaVersion: 1, plates: [] })),
      fc.constant(JSON.stringify({ schemaVersion: 2, plates: [] })),
      fc.constant(JSON.stringify({ schemaVersion: 1, plates: "x" })),
      fc.array(validEntry, { maxLength: 3 }).map((plates) => JSON.stringify({ schemaVersion: 2, plates })),
      fc.array(validEntry, { maxLength: 3 }).map((plates) => JSON.stringify(plates)),
    );
    fc.assert(
      fc.property(wrongShape, (text) => {
        expect(parsePlates(text)).toEqual([]);
      }),
      { numRuns: 100 },
    );
  });
});
