/// <reference lib="dom" />
/** DOM helpers for the Dashboard. Text goes through textContent and attributes through setAttribute, never through HTML strings. */

export interface SvgNode {
  tag: string;
  attrs?: Record<string, string | number>;
  text?: string;
  children?: SvgNode[];
}

const SVG_NS = "http://www.w3.org/2000/svg";

export type BadgeTone = "pass" | "fail" | "warn" | "neutral";
export type GaugeTone = "brass" | "pass" | "warn" | "fail";
export type ButtonTone = "primary" | "quiet" | "danger";

const BADGE_CLASS: Record<BadgeTone, string | null> = {
  pass: "pass",
  fail: "fail",
  warn: "inconclusive",
  neutral: null,
};

const GAUGE_STATE: Record<GaugeTone, string | null> = {
  brass: null,
  pass: "pass",
  fail: "fail",
  warn: "inconclusive",
};

let idCounter = 0;
function nextId(prefix: string): string {
  idCounter += 1;
  return `${prefix}-${idCounter}`;
}

function make<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const element = doc.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

export function svgEl(doc: Document, node: SvgNode): SVGElement {
  const element = doc.createElementNS(SVG_NS, node.tag) as SVGElement;
  for (const [name, value] of Object.entries(node.attrs ?? {})) element.setAttribute(name, String(value));
  if (node.text !== undefined) element.textContent = node.text;
  for (const child of node.children ?? []) element.appendChild(svgEl(doc, child));
  return element;
}

export function panel(
  doc: Document,
  opts: { title: string; headingLevel?: 2 | 3; riveted?: boolean; className?: string },
  ...children: Node[]
): HTMLElement {
  const section = make(doc, "section", opts.className ? `panel ${opts.className}` : "panel");
  if (opts.riveted === false) section.setAttribute("data-riveted", "false");
  const heading = make(doc, opts.headingLevel === 3 ? "h3" : "h2", undefined, opts.title);
  heading.id = nextId("panel-title");
  section.setAttribute("aria-labelledby", heading.id);
  section.append(heading, ...children);
  return section;
}

const DIAL_SWEEP_DEGREES = 240;
const DIAL_RADIUS = 40;

function needleAngle(value: number, max: number): number {
  const fraction = max > 0 && Number.isFinite(value) ? Math.min(Math.max(value / max, 0), 1) : 0;
  return -DIAL_SWEEP_DEGREES / 2 + fraction * DIAL_SWEEP_DEGREES;
}

export function gauge(
  doc: Document,
  opts: { label: string; value: number; max: number; unit?: string; tone?: GaugeTone },
): HTMLElement {
  const root = make(doc, "div", "gauge");
  const state = GAUGE_STATE[opts.tone ?? "brass"];
  if (state) root.setAttribute("data-state", state);
  const valueText = `${opts.value}${opts.unit ? ` ${opts.unit}` : ""} of ${opts.max}`;
  root.setAttribute("role", "group");
  root.setAttribute("aria-label", `${opts.label}: ${valueText}`);
  const dial: SvgNode = {
    tag: "svg",
    attrs: { viewBox: "0 0 100 60", width: 100, height: 60, "aria-hidden": "true", focusable: "false" },
    children: [
      { tag: "circle", attrs: { cx: 50, cy: 50, r: DIAL_RADIUS, fill: "none", stroke: "currentColor", "stroke-width": 2 } },
      {
        tag: "line",
        attrs: {
          x1: 50,
          y1: 50,
          x2: 50,
          y2: 50 - DIAL_RADIUS + 6,
          stroke: "currentColor",
          "stroke-width": 3,
          transform: `rotate(${needleAngle(opts.value, opts.max)} 50 50)`,
        },
      },
    ],
  };
  root.append(
    svgEl(doc, dial),
    make(doc, "span", undefined, valueText),
    make(doc, "span", undefined, opts.label),
  );
  return root;
}

export function badge(doc: Document, text: string, tone: BadgeTone): HTMLElement {
  const toneClass = BADGE_CLASS[tone];
  return make(doc, "span", toneClass ? `badge ${toneClass}` : "badge", text);
}

export function button(
  doc: Document,
  opts: { label: string; onClick?: () => void; href?: string; tone?: ButtonTone },
): HTMLElement {
  const className = opts.tone === "danger" ? "btn danger" : "btn";
  if (opts.href !== undefined) {
    const anchor = make(doc, "a", className, opts.label);
    anchor.setAttribute("href", opts.href);
    if (opts.onClick) anchor.addEventListener("click", opts.onClick);
    return anchor;
  }
  const element = make(doc, "button", className, opts.label);
  element.setAttribute("type", "button");
  if (opts.onClick) element.addEventListener("click", opts.onClick);
  return element;
}

function cell(doc: Document, tag: "td" | "th", text: string, scope?: string): HTMLElement {
  const element = make(doc, tag, undefined, text);
  if (scope) element.setAttribute("scope", scope);
  return element;
}

function bodyRow(doc: Document, values: string[], rowHeader: boolean): HTMLElement {
  const row = make(doc, "tr");
  values.forEach((value, index) => {
    row.appendChild(rowHeader && index === 0 ? cell(doc, "th", value, "row") : cell(doc, "td", value));
  });
  return row;
}

export function dataTable(
  doc: Document,
  opts: { caption: string; columns: string[]; rows: string[][]; totals?: string[] },
): HTMLElement {
  const wrapper = make(doc, "div");
  wrapper.style.overflowX = "auto";
  wrapper.setAttribute("tabindex", "0");
  wrapper.setAttribute("role", "region");
  const table = make(doc, "table", "table");
  const caption = make(doc, "caption", undefined, opts.caption);
  caption.id = nextId("table-caption");
  wrapper.setAttribute("aria-labelledby", caption.id);
  const head = make(doc, "thead");
  const headRow = make(doc, "tr");
  for (const column of opts.columns) headRow.appendChild(cell(doc, "th", column, "col"));
  head.appendChild(headRow);
  const body = make(doc, "tbody");
  for (const values of opts.rows) body.appendChild(bodyRow(doc, values, false));
  table.append(caption, head, body);
  if (opts.totals) {
    const foot = make(doc, "tfoot");
    foot.appendChild(bodyRow(doc, opts.totals, true));
    table.appendChild(foot);
  }
  wrapper.appendChild(table);
  return wrapper;
}
