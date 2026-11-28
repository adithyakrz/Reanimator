import path from "node:path";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { ASSET_TYPES, resolveAsset } from "../../src/server/static.js";

const webRoot = path.resolve("fixture-web-root");

const segment = fc.stringMatching(/^[a-z0-9_-]{1,8}$/);
const folders = fc.array(segment, { maxLength: 3 });
const assetExtension = fc.constantFrom(...Object.keys(ASSET_TYPES));
const unsupportedExtension = fc.constantFrom(".exe", ".txt", ".map", ".ts", "");
const assetPath = fc.tuple(folders, segment, assetExtension).map(([dirs, name, ext]) => ({
  relative: ["assets", ...dirs, name + ext].join("/"),
  ext,
}));

const insert = <T>(items: T[], index: number, item: T): T[] => {
  const at = index % (items.length + 1);
  return [...items.slice(0, at), item, ...items.slice(at)];
};

// Feature: reanimator, Property 57: Asset paths resolve safely and with the right content type
// **Validates: Requirements 15.51, 15.52**
describe("Property 57: Asset paths resolve safely and with the right content type", () => {
  it("resolves a supported file under assets to the file inside the web root with its table type", () => {
    fc.assert(
      fc.property(assetPath, ({ relative, ext }) => {
        const result = resolveAsset(webRoot, "/" + relative);
        expect(result).toEqual({ file: path.resolve(webRoot, relative), type: ASSET_TYPES[ext] });
      }),
      { numRuns: 100 },
    );
  });

  it("returns null for a . or .. segment, a NUL, a backslash, or an invalid percent escape", () => {
    const bad = fc.constantFrom("..", ".", "%2e%2e", "%2E", "a%00b", "a%5cb", "a%5Cb", "%", "%zz", "%E0%A4%A");
    fc.assert(
      fc.property(assetPath, bad, fc.nat(), ({ relative }, token, index) => {
        const parts = insert(relative.split("/").slice(1), index, token);
        expect(resolveAsset(webRoot, "/assets/" + parts.join("/"))).toBeNull();
      }),
      { numRuns: 100 },
    );
  });

  it("returns null when the path resolves outside the web root", () => {
    fc.assert(
      fc.property(assetPath, fc.constantFrom("//", "/%2F", "/%2f"), ({ relative }, prefix) => {
        expect(resolveAsset(webRoot, prefix + relative)).toBeNull();
      }),
      { numRuns: 100 },
    );
  });

  it("returns null for an unsupported extension", () => {
    fc.assert(
      fc.property(folders, segment, unsupportedExtension, (dirs, name, ext) => {
        expect(resolveAsset(webRoot, "/" + ["assets", ...dirs, name + ext].join("/"))).toBeNull();
      }),
      { numRuns: 100 },
    );
  });

  it("returns null for an asset extension outside the assets folder, including .json", () => {
    fc.assert(
      fc.property(
        fc.array(segment, { maxLength: 3 }),
        segment.filter((name) => name !== "assets"),
        segment,
        assetExtension,
        (dirs, first, name, ext) => {
          expect(resolveAsset(webRoot, "/" + [first, ...dirs, name + ext].join("/"))).toBeNull();
        },
      ),
      { numRuns: 100 },
    );
  });

  it("resolves / to index.html", () => {
    expect(resolveAsset(webRoot, "/")).toEqual({
      file: path.resolve(webRoot, "index.html"),
      type: "text/html; charset=utf-8",
    });
  });
});
