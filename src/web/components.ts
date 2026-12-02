/// <reference lib="dom" />
/** DOM helpers for the Dashboard. Text goes through textContent and attributes through setAttribute, never through HTML strings. */
import type { LogLevel } from "../pipeline/events.js";
import type { StepName } from "../report/report.js";
import { cornerOrnament, fleuron, arcPath, path, tickPath } from "./svg/ornaments.js";
import {
  filterLogs,
  gaugeAngle,
  gaugeColour,
  STEP_LABEL,
  STEP_ORDER,
  type GaugeColour,
  type GaugeCounts,
  type LogLineView,
} from "./view-models.js";

export interface SvgNode {
  tag: string;
  attrs?: Record<string, string | number>;
  text?: string;
  children?: SvgNode[];
}

const SVG_NS = "http://www.w3.org/2000/svg";

export type BadgeTone = "pass" | "fail" | "warn" | "neutral" | "plain";
export type GaugeTone = GaugeColour;
export type ButtonTone = "primary" | "quiet" | "danger" | "strong";

const BADGE_CLASS: Record<BadgeTone, string | null> = {
  pass: "pass",
  fail: "fail",
  warn: "inconclusive",
  neutral: null,
  plain: "plain",
};

const GAUGE_STATE: Record<GaugeTone, string> = {
  neutral: "neutral",
  pass: "pass",
  fail: "fail",
  warn: "inconclusive",
};

const BUTTON_CLASS: Record<ButtonTone, string> = {
  primary: "btn primary",
  quiet: "btn quiet",
  danger: "btn danger",
  strong: "btn strong",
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

/** An engraved double-rule frame: inner rule, four brass corner flourishes and a top fleuron. Purely decorative. */
export function frame(doc: Document, withFleuron = true): HTMLElement {
  const holder = make(doc, "span", "frame");
  holder.setAttribute("aria-hidden", "true");
  const corners = (["tl", "tr", "bl", "br"] as const).map((position) => svgEl(doc, cornerOrnament(position)));
  holder.append(...corners, ...(withFleuron ? [svgEl(doc, fleuron())] : []));
  return holder;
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
  section.append(frame(doc), heading, ...children);
  return section;
}

const DIAL_CENTER = { x: 60, y: 52 };
const DIAL_RADIUS = 42;
const DIAL_SWEEP = 120;
const DIAL_TICKS = Array.from({ length: 13 }, (_, i) => -DIAL_SWEEP + i * 20);

function dialArt(angle: number): SvgNode[] {
  const { x, y } = DIAL_CENTER;
  return [
    path(arcPath(x, y, DIAL_RADIUS + 5, -DIAL_SWEEP, DIAL_SWEEP), "dial-line"),
    path(arcPath(x, y, DIAL_RADIUS - 1, -DIAL_SWEEP, DIAL_SWEEP), "dial-line dial-thin"),
    path(tickPath(x, y, DIAL_RADIUS - 8, DIAL_RADIUS - 1, DIAL_TICKS), "dial-line dial-thin"),
    path(tickPath(x, y, DIAL_RADIUS - 12, DIAL_RADIUS - 1, [-DIAL_SWEEP, 0, DIAL_SWEEP]), "dial-line"),
    path(`M${x - 22} ${y + 12} H${x + 22} M${x - 14} ${y + 17} H${x + 14}`, "dial-line dial-thin"),
    {
      tag: "line",
      attrs: {
        x1: x,
        y1: y,
        x2: x,
        y2: y - DIAL_RADIUS + 8,
        class: "dial-needle",
        transform: `rotate(${angle} ${x} ${y})`,
        style: `--angle: ${angle}deg`,
      },
    },
    path(`M${x - 5} ${y} a5 5 0 1 0 10 0 a5 5 0 1 0 -10 0`, "dial-hub"),
  ];
}

export function gauge(
  doc: Document,
  opts: { label: string; value: number; max: number; counts: GaugeCounts; unit?: string; valueText?: string; settled?: boolean },
): HTMLElement {
  const root = make(doc, "div", "gauge");
  // `settled`: the run stopped because no patch was needed, so a zero count is not a failure.
  root.setAttribute("data-state", opts.settled === true ? "settled" : GAUGE_STATE[gaugeColour(opts.value, opts.max, opts.counts)]);
  const valueText = opts.valueText ?? `${opts.value}${opts.unit ? ` ${opts.unit}` : ""} of ${opts.max}`;
  root.setAttribute("role", "group");
  root.setAttribute("aria-label", `${opts.label}: ${valueText}`);
  const dial: SvgNode = {
    tag: "svg",
    attrs: { viewBox: "0 0 120 78", width: 120, height: 78, class: "dial", "aria-hidden": "true", focusable: "false" },
    children: dialArt(gaugeAngle(opts.value, opts.max)),
  };
  root.append(
    svgEl(doc, dial),
    make(doc, "span", undefined, valueText),
    make(doc, "span", undefined, opts.label),
  );
  return root;
}
/** A file chip: the short name and its state word are both visible, so the state never rests on colour alone. */
export function stateChip(doc: Document, opts: { name: string; state: string; title: string }): HTMLElement {
  const chip = make(doc, "li", "chip state-chip");
  chip.setAttribute("data-state", opts.state);
  chip.setAttribute("title", opts.title);
  const name = make(doc, "span", "chip-name", opts.name);
  name.setAttribute("aria-hidden", "true");
  chip.append(
    name,
    make(doc, "span", "visually-hidden", `${opts.title}, `),
    make(doc, "span", "chip-state", opts.state),
  );
  return chip;
}
export function badge(doc: Document, text: string, tone: BadgeTone): HTMLElement {
  const toneClass = BADGE_CLASS[tone];
  return make(doc, "span", toneClass ? `badge ${toneClass}` : "badge", text);
}

export function button(
  doc: Document,
  opts: { label: string; onClick?: () => void; href?: string; tone?: ButtonTone },
): HTMLElement {
  const className = BUTTON_CLASS[opts.tone ?? "primary"];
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

const openTerms = new WeakSet<Document>();

// A hovered tooltip has no focus, so Escape must be caught at the document to dismiss it (WCAG 1.4.13).
function closeTermsOnEscape(doc: Document): void {
  if (openTerms.has(doc) || typeof doc.addEventListener !== "function") return;
  openTerms.add(doc);
  const closeAll = (): void => {
    for (const term of Array.from(doc.querySelectorAll('.term[data-open="true"]'))) term.setAttribute("data-open", "false");
  };
  doc.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeAll();
  });
  const repositionAll = (): void => {
    for (const term of Array.from(doc.querySelectorAll('.term[data-open="true"]'))) {
      const trigger = term.querySelector<HTMLElement>(".term-label");
      const tip = term.querySelector<HTMLElement>(".term-tip");
      if (trigger !== null && tip !== null) placeTip(doc, trigger, tip);
    }
  };
  doc.addEventListener("scroll", repositionAll, { capture: true, passive: true });
}

const TIP_GAP_PX = 6;
const TIP_MARGIN_PX = 8;

// The tooltip is position: fixed so the scroll containers around tables cannot clip it.
function placeTip(doc: Document, trigger: HTMLElement, tip: HTMLElement): void {
  const view = doc.defaultView;
  if (view === null || view === undefined || typeof trigger.getBoundingClientRect !== "function") return;
  const anchor = trigger.getBoundingClientRect();
  const width = tip.offsetWidth;
  const height = tip.offsetHeight;
  const left = Math.min(Math.max(TIP_MARGIN_PX, anchor.left), view.innerWidth - width - TIP_MARGIN_PX);
  const below = anchor.bottom + TIP_GAP_PX;
  const top = below + height > view.innerHeight - TIP_MARGIN_PX ? anchor.top - TIP_GAP_PX - height : below;
  tip.style.left = `${Math.max(TIP_MARGIN_PX, left)}px`;
  tip.style.top = `${Math.max(TIP_MARGIN_PX, top)}px`;
}

/** A focusable label such as CJS with a tooltip that opens on hover and focus and closes on Escape. */
export function termLabel(doc: Document, label: string, help: string): HTMLElement {
  closeTermsOnEscape(doc);
  const holder = make(doc, "span", "term");
  holder.setAttribute("data-open", "false");
  const trigger = make(doc, "span", "term-label", label);
  const tip = make(doc, "span", "term-tip", help);
  tip.id = nextId("term-tip");
  tip.setAttribute("role", "tooltip");
  trigger.setAttribute("tabindex", "0");
  trigger.setAttribute("aria-describedby", tip.id);
  const setOpen = (open: boolean): void => {
    holder.setAttribute("data-open", String(open));
    if (open) placeTip(doc, trigger, tip);
  };
  trigger.addEventListener("focus", () => setOpen(true));
  trigger.addEventListener("blur", () => setOpen(false));
  trigger.addEventListener("keydown", (event) => {
    if ((event as KeyboardEvent).key === "Escape") setOpen(false);
  });
  holder.addEventListener("mouseenter", () => setOpen(true));
  holder.addEventListener("mouseleave", () => setOpen(false));
  holder.append(trigger, tip);
  return holder;
}

const TERM = /\b(CJS|ESM)\b/;

/** Splits text so each CJS or ESM becomes a termLabel; with `seen`, only the first of each term in a block does. */
export function withTerms(doc: Document, text: string, help: string, seen?: Set<string>): (HTMLElement | string)[] {
  return text.split(TERM).filter((part) => part !== "").map((part) => {
    if (!TERM.test(part) || seen?.has(part)) return part;
    seen?.add(part);
    return termLabel(doc, part, help);
  });
}

export type TableCell = string | Node;

function cell(doc: Document, tag: "td" | "th", content: TableCell, scope?: string): HTMLElement {
  const element = make(doc, tag, undefined, typeof content === "string" ? content : undefined);
  if (typeof content !== "string") element.append(content);
  if (scope) element.setAttribute("scope", scope);
  return element;
}

function bodyRow(doc: Document, values: TableCell[], rowHeader: boolean, labels?: string[]): HTMLElement {
  const row = make(doc, "tr");
  values.forEach((value, index) => {
    const element = rowHeader && index === 0 ? cell(doc, "th", value, "row") : cell(doc, "td", value);
    const label = labels?.[index];
    if (label !== undefined) element.setAttribute("data-label", label);
    row.appendChild(element);
  });
  return row;
}

// Browsers drop table semantics once CSS changes the display of table parts, so stacked tables restate them as ARIA roles.
function restateTableRoles(table: HTMLElement, head: HTMLElement, headRow: HTMLElement, headers: HTMLElement[], body: HTMLElement, rows: HTMLElement[]): void {
  table.setAttribute("role", "table");
  for (const group of [head, body]) group.setAttribute("role", "rowgroup");
  for (const row of [headRow, ...rows]) row.setAttribute("role", "row");
  for (const header of headers) header.setAttribute("role", "columnheader");
  for (const row of rows) {
    for (const part of row.children as unknown as Iterable<HTMLElement>) part.setAttribute("role", "cell");
  }
}

export function dataTable(
  doc: Document,
  opts: {
    caption: string;
    columns: TableCell[];
    rows: TableCell[][];
    totals?: string[];
    className?: string;
    stacked?: boolean;
    hideCaption?: boolean;
    regionLabel?: string;
    onRows?: (rows: HTMLElement[]) => void;
  },
): HTMLElement {
  const wrapper = make(doc, "div");
  wrapper.style.overflowX = "auto";
  wrapper.setAttribute("tabindex", "0");
  wrapper.setAttribute("role", "region");
  if (opts.regionLabel !== undefined) wrapper.setAttribute("aria-label", opts.regionLabel);
  const classes = ["table", opts.className, opts.stacked ? "stacked" : undefined].filter((c) => c !== undefined).join(" ");
  const table = make(doc, "table", classes);
  const caption = make(doc, "caption", opts.hideCaption ? "visually-hidden" : undefined, opts.caption);
  caption.id = nextId("table-caption");
  wrapper.setAttribute("aria-labelledby", caption.id);
  const head = make(doc, "thead");
  const headRow = make(doc, "tr");
  const headers = opts.columns.map((column) => cell(doc, "th", column, "col"));
  for (const header of headers) headRow.appendChild(header);
  head.appendChild(headRow);
  const body = make(doc, "tbody");
  const labels = opts.stacked ? opts.columns.map((c) => (typeof c === "string" ? c : (c.textContent ?? ""))) : undefined;
  const rows = opts.rows.map((values) => bodyRow(doc, values, false, labels));
  for (const row of rows) body.appendChild(row);
  opts.onRows?.(rows);
  table.append(caption, head, body);
  if (opts.stacked) restateTableRoles(table, head, headRow, headers, body, rows);
  if (opts.totals) {
    const foot = make(doc, "tfoot");
    foot.appendChild(bodyRow(doc, opts.totals, true));
    table.appendChild(foot);
  }
  wrapper.appendChild(table);
  return wrapper;
}

const LOG_LEVELS: readonly LogLevel[] = ["info", "warn", "error"];
const LEVEL_LABEL: Readonly<Record<LogLevel, string>> = { info: "Info", warn: "Warn", error: "Error" };
const PIN_TOLERANCE_PX = 8;

export function clockTime(at: string): string {
  const time = new Date(at);
  return Number.isNaN(time.getTime()) ? at : time.toISOString().slice(11, 19);
}

function logLine(doc: Document, line: LogLineView): HTMLElement {
  const element = make(doc, "div", "logline");
  element.setAttribute("data-level", line.level);
  element.setAttribute("data-step", line.step);
  const time = make(doc, "time", undefined, clockTime(line.at));
  time.setAttribute("title", line.at);
  element.append(time, ` ${line.level.toUpperCase()} ${STEP_LABEL[line.step]} `, make(doc, "span", "logmessage", line.message));
  return element;
}

function filterBox<T extends string>(doc: Document, group: string, value: T, label: string, checked: boolean, onChange: () => void): HTMLElement {
  const box = make(doc, "label");
  const input = make(doc, "input");
  input.setAttribute("type", "checkbox");
  input.setAttribute("name", group);
  input.setAttribute("value", value);
  input.checked = checked;
  input.addEventListener("change", onChange);
  box.append(input, ` ${label}`);
  return box;
}

function filterFieldset(
  doc: Document,
  legend: string,
  group: string,
  values: readonly string[],
  labels: Readonly<Record<string, string>>,
  selected: readonly string[],
  onChange: () => void,
): HTMLElement {
  const fieldset = make(doc, "fieldset");
  fieldset.appendChild(make(doc, "legend", undefined, legend));
  for (const value of values) {
    fieldset.appendChild(filterBox(doc, group, value, labels[value] ?? value, selected.includes(value), onChange));
  }
  return fieldset;
}

function checkedValues<T extends string>(root: HTMLElement, group: string): Set<T> {
  const inputs = root.querySelectorAll<HTMLInputElement>(`input[name="${group}"]`);
  return new Set(Array.from(inputs).filter((input) => input.checked).map((input) => input.value as T));
}

export function logView(
  doc: Document,
  opts: { lines: LogLineView[]; levels: LogLevel[]; steps: StepName[]; dropped: number },
): HTMLElement {
  const root = make(doc, "div", "logview-wrap");
  const log = make(doc, "div", "logview");
  log.setAttribute("role", "log");
  log.setAttribute("aria-live", "off");
  log.setAttribute("aria-label", "Pipeline log");
  log.setAttribute("tabindex", "0");
  const status = make(doc, "p");
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  const jump = button(doc, { label: "Jump to newest", tone: "quiet" });
  let pinned = true;

  const syncJump = (): void => {
    jump.hidden = pinned;
  };
  const render = (): void => {
    const shown = filterLogs(opts.lines, {
      levels: checkedValues<LogLevel>(root, "log-level"),
      steps: checkedValues<StepName>(root, "log-step"),
    });
    log.replaceChildren(...shown.map((line) => logLine(doc, line)));
    status.textContent = `${shown.length} of ${opts.lines.length} lines shown`;
    if (pinned) log.scrollTop = log.scrollHeight;
  };
  log.addEventListener("scroll", () => {
    pinned = log.scrollHeight - log.scrollTop - log.clientHeight <= PIN_TOLERANCE_PX;
    syncJump();
  });
  jump.addEventListener("click", () => {
    pinned = true;
    log.scrollTop = log.scrollHeight;
    syncJump();
  });

  root.append(
    filterFieldset(doc, "Levels", "log-level", LOG_LEVELS, LEVEL_LABEL, opts.levels, render),
    filterFieldset(doc, "Steps", "log-step", STEP_ORDER, STEP_LABEL, opts.steps, render),
    status,
  );
  if (opts.dropped > 0) root.appendChild(make(doc, "p", "log-dropped", `${opts.dropped} log lines were dropped.`));
  root.append(log, jump);
  render();
  syncJump();
  return root;
}

