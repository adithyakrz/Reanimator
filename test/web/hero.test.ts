import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { cacheControlFor, resolveAsset } from "../../src/server/static.js";

const WEB_DIR = join(__dirname, "..", "..", "src", "web");
const html = readFileSync(join(WEB_DIR, "index.html"), "utf8");
const css = readFileSync(join(WEB_DIR, "styles.css"), "utf8");

function imgTag(file: string): string {
  const tag = new RegExp(`<img[^>]*${file}[^>]*>`).exec(html)?.[0];
  expect(tag, file).toBeDefined();
  return tag as string;
}

describe("hero markup", () => {
  it.each(["hero-bg.webp", "hero-subject.webp"])("loads %s eagerly with high priority and a fixed size", (file) => {
    const tag = imgTag(file);
    expect(tag).toContain('loading="eager"');
    expect(tag).toContain('fetchpriority="high"');
    expect(tag).toMatch(/width="\d+"/);
    expect(tag).toMatch(/height="\d+"/);
  });

  it("hides the background image from assistive technology and describes the subject", () => {
    expect(imgTag("hero-bg.webp")).toContain('alt=""');
    expect(imgTag("hero-subject.webp")).toMatch(/alt="[^"]{10,}"/);
  });

  it("offers an orange primary action and an outlined secondary action", () => {
    expect(html).toMatch(/class="btn primary"[^>]*>Resurrect a package/);
    expect(html).toMatch(/id="hero-scan" class="btn quiet"/);
  });

  it("states that random testing is not a proof", () => {
    expect(html).toContain("evidence, not formal proof");
  });

  it("ships the optimized images", () => {
    for (const file of ["hero-bg.webp", "hero-subject.webp", "shell-bg.webp"]) {
      const full = join(WEB_DIR, "assets", "img", file);
      expect(existsSync(full), file).toBe(true);
      expect(statSync(full).size).toBeLessThan(400 * 1024);
    }
  });

  it("keeps the hero image off data panels", () => {
    const backgrounds = [...css.matchAll(/([^{}]+)\{[^}]*url\("assets\/img\/(?:hero|shell)-/g)].map((m) => m[1]!.trim());
    expect(backgrounds.filter((s) => /panel|logview|table|state-block/.test(s))).toEqual([]);
  });

  it("stacks the subject under the text on small screens and floats only without reduced motion", () => {
    const mobile = css.slice(css.indexOf("@media (max-width: 639px)"));
    expect(/\.hero\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\)/.exec(mobile)).not.toBeNull();
    const motion = css.slice(css.indexOf("@media (prefers-reduced-motion: no-preference)"));
    expect(/\.hero-subject\s*\{[^}]*animation:\s*float/.exec(motion)).not.toBeNull();
  });
});

describe("static assets", () => {
  it("serves images and fonts with long cache headers and pages revalidated", () => {
    expect(cacheControlFor("/x/hero-bg.webp")).toBe("public, max-age=86400");
    expect(cacheControlFor("/x/font.woff2")).toBe("public, max-age=86400");
    expect(cacheControlFor("/x/app.js")).toBe("no-cache");
    expect(cacheControlFor("/x/index.html")).toBe("no-cache");
  });

  it("maps webp to image/webp and refuses traversal", () => {
    expect(resolveAsset(WEB_DIR, "/assets/img/hero-bg.webp")?.type).toBe("image/webp");
    expect(resolveAsset(WEB_DIR, "/assets/../package.json")).toBeNull();
    expect(resolveAsset(WEB_DIR, "/assets/%2e%2e/package.json")).toBeNull();
  });
});
