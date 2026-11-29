/** Maps a request path to a file under the web root, or null when the path is unsafe or unsupported. */
import path from "node:path";

export const ASSET_TYPES: Record<string, string> = {
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".json": "application/json; charset=utf-8",
};

export const PAGE_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
};

const CACHEABLE_EXTENSIONS = new Set([".woff2", ".webp", ".png", ".jpg", ".jpeg", ".svg"]);
const CACHE_SECONDS = 86400;

/** Fonts and images change only with a release, so browsers may keep them for a day. Everything else is revalidated. */
export function cacheControlFor(file: string): string {
  return CACHEABLE_EXTENSIONS.has(path.extname(file).toLowerCase()) ? `public, max-age=${CACHE_SECONDS}` : "no-cache";
}

function decodePath(requestPath: string): string | null {
  try {
    const decoded = decodeURIComponent(requestPath);
    return decoded.includes("\0") || decoded.includes("\\") ? null : decoded;
  } catch {
    return null;
  }
}

export function resolveAsset(webRoot: string, requestPath: string): { file: string; type: string } | null {
  const decoded = decodePath(requestPath);
  if (decoded === null) return null;
  const relative = decoded === "/" ? "index.html" : decoded.replace(/^\//, "");
  const segments = relative.split("/");
  if (segments.some((segment) => segment === ".." || segment === ".")) return null;
  const root = path.resolve(webRoot);
  const file = path.resolve(root, relative);
  if (!file.startsWith(root + path.sep)) return null;
  const extension = path.extname(file).toLowerCase();
  const pageType = Object.hasOwn(PAGE_TYPES, extension) ? PAGE_TYPES[extension] : undefined;
  if (pageType !== undefined) return { file, type: pageType };
  const assetType = Object.hasOwn(ASSET_TYPES, extension) ? ASSET_TYPES[extension] : undefined;
  if (assetType === undefined || segments[0] !== "assets") return null;
  return { file, type: assetType };
}
