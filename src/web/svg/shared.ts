/** Shared builders for the SVG Instruments. Pure functions that return SvgNode trees. */
import type { SvgNode } from "../components.js";

export function instrumentSvg(opts: {
  id: string;
  viewBox: string;
  title: string;
  desc: string;
  className?: string;
  children: SvgNode[];
}): SvgNode {
  const [, , width, height] = opts.viewBox.split(" ");
  return {
    tag: "svg",
    attrs: {
      role: "img",
      "aria-labelledby": `${opts.id}-title ${opts.id}-desc`,
      viewBox: opts.viewBox,
      width: width ?? "",
      height: height ?? "",
      focusable: "false",
      class: opts.className ?? "instrument",
    },
    children: [
      { tag: "title", attrs: { id: `${opts.id}-title` }, text: opts.title },
      { tag: "desc", attrs: { id: `${opts.id}-desc` }, text: opts.desc },
      ...opts.children,
    ],
  };
}

export function decorative(...children: SvgNode[]): SvgNode {
  return { tag: "g", attrs: { "aria-hidden": "true" }, children };
}

export function shortLabel(name: string, max: number): string {
  const chars = [...name];
  return chars.length <= max ? name : `${chars.slice(0, max - 1).join("")}\u2026`;
}

export function textNode(
  text: string,
  x: number,
  y: number,
  className: string,
  extra: Record<string, string | number> = {},
): SvgNode {
  return { tag: "text", attrs: { x, y, class: className, ...extra }, text };
}

export function rect(
  x: number,
  y: number,
  width: number,
  height: number,
  className: string,
  extra: Record<string, string | number> = {},
): SvgNode {
  return { tag: "rect", attrs: { x, y, width, height, class: className, ...extra } };
}

export function line(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  className: string,
): SvgNode {
  return { tag: "line", attrs: { x1, y1, x2, y2, class: className } };
}
