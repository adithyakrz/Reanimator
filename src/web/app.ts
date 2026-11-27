/// <reference lib="dom" />
/** Dashboard entry point: hash routing, Graveyard, Progress_View, Report_View and the server health banner. */
import type { JobEvent } from "../pipeline/events.js";
import type { EquivalenceReport } from "../report/report.js";
import type { ScanResult } from "../scanner/scanner.js";
import {
  initialProgress,
  progressReducer,
  reportView,
  STEP_ORDER,
  tombstonesFrom,
  type ProgressState,
  type TombstoneView,
} from "./view-models.js";

export const HEALTH_POLL_MS = 5000;

export type Route =
  | { view: "graveyard" }
  | { view: "progress"; jobId: string | null }
  | { view: "report"; jobId: string | null };

export interface AppEnv {
  document: Document;
  fetch: typeof fetch;
  EventSource: typeof EventSource;
  getHash(): string;
  setHash(hash: string): void;
  onHashChange(listener: () => void): void;
}

export function parseRoute(hash: string): Route {
  const [, view, id] = hash.replace(/^#/, "").split("/");
  const jobId = id === undefined || id === "" ? null : decodeURIComponent(id);
  if (view === "progress") return { view, jobId };
  if (view === "report") return { view, jobId };
  return { view: "graveyard" };
}

function el<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  text?: string,
  className?: string,
): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className !== undefined) node.className = className;
  return node;
}

function replaceContent(section: HTMLElement, ...children: Node[]): void {
  section.replaceChildren(...children);
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

async function apiError(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: string };
    return body.error ?? `Request failed with status ${res.status}.`;
  } catch {
    return `Request failed with status ${res.status}.`;
  }
}

export function startApp(env: AppEnv): void {
  const doc = env.document;
  const byId = (id: string): HTMLElement => {
    const node = doc.getElementById(id);
    if (node === null) throw new Error(`Missing element #${id}`);
    return node;
  };
  const banner = byId("server-banner");
  const views = {
    graveyard: byId("view-graveyard"),
    progress: byId("view-progress"),
    report: byId("view-report"),
  };
  let closeStream: (() => void) | undefined;

  const setReachable = (reachable: boolean): void => {
    banner.hidden = reachable;
  };

  const request = async (input: string, init?: RequestInit): Promise<Response> => {
    try {
      return await env.fetch(input, init);
    } catch (e) {
      setReachable(false);
      throw e;
    }
  };

  const pollHealth = async (): Promise<void> => {
    try {
      const res = await env.fetch("/api/health");
      setReachable(res.ok);
    } catch {
      setReachable(false);
    }
  };

  const showView = (name: keyof typeof views): void => {
    for (const [key, section] of Object.entries(views)) section.hidden = key !== name;
  };

  const startResurrection = async (tombstone: TombstoneView, status: HTMLElement): Promise<void> => {
    const spec = tombstone.version === "unknown" ? tombstone.name : `${tombstone.name}@${tombstone.version}`;
    try {
      const res = await request("/api/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ package: spec }),
      });
      if (!res.ok) {
        status.textContent = await apiError(res);
        return;
      }
      const { jobId } = (await res.json()) as { jobId: string };
      env.setHash(`#/progress/${encodeURIComponent(jobId)}`);
    } catch (e) {
      status.textContent = errorMessage(e);
    }
  };

  const tombstoneCard = (t: TombstoneView, status: HTMLElement): HTMLElement => {
    const card = el(doc, "article", undefined, "tombstone");
    card.append(el(doc, "h3", t.name), el(doc, "p", `Version ${t.version}`), el(doc, "p", `Last published ${t.lastPublish}`));
    const reasons = el(doc, "p");
    for (const reason of t.reasons) reasons.append(el(doc, "span", reason, "chip"));
    const button = el(doc, "button", "Resurrect");
    button.type = "button";
    button.addEventListener("click", () => void startResurrection(t, status));
    card.append(reasons, button);
    return card;
  };

  const renderTombstones = (container: HTMLElement, tombstones: TombstoneView[], status: HTMLElement): void => {
    if (tombstones.length === 0) {
      replaceContent(container, el(doc, "p", "No dead packages were found.", "muted"));
      return;
    }
    const grid = el(doc, "div", undefined, "graveyard-grid");
    grid.append(...tombstones.map((t) => tombstoneCard(t, status)));
    replaceContent(container, grid);
  };

  const scanFile = async (file: File, results: HTMLElement, status: HTMLElement): Promise<void> => {
    status.textContent = "";
    try {
      const res = await request("/api/scan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filename: file.name, content: await file.text() }),
      });
      if (!res.ok) {
        status.textContent = await apiError(res);
        return;
      }
      renderTombstones(results, tombstonesFrom((await res.json()) as ScanResult), status);
    } catch (e) {
      status.textContent = errorMessage(e);
    }
  };

  const renderGraveyard = (): void => {
    const input = el(doc, "input");
    input.type = "file";
    input.id = "manifest-input";
    input.accept = ".json,.lock,.yaml,.yml";
    const label = el(doc, "label", "Scan a dependency manifest: ");
    label.append(input);
    const status = el(doc, "p", undefined, "step-reason");
    status.setAttribute("role", "status");
    const results = el(doc, "div");
    results.id = "graveyard-results";
    replaceContent(views.graveyard, el(doc, "h2", "Graveyard"), label, status, results);
    renderTombstones(results, [], status);
    input.addEventListener("change", () => {
      const file = input.files?.[0];
      if (file !== undefined) void scanFile(file, results, status);
    });
  };

  const stepItem = (name: string, state: ProgressState["steps"][keyof ProgressState["steps"]]): HTMLElement => {
    const item = el(doc, "li", undefined, `step ${state.status}`);
    const candle = el(doc, "span", "\u{1F56F}", state.status === "running" ? "candle running" : "candle");
    candle.setAttribute("aria-hidden", "true");
    item.append(candle, el(doc, "strong", ` ${name}`), el(doc, "p", state.status));
    if (state.status === "failed" && state.reason !== undefined) item.append(el(doc, "p", state.reason, "step-reason"));
    return item;
  };

  const renderProgress = (jobId: string, state: ProgressState): void => {
    const list = el(doc, "ol", undefined, "steps");
    list.append(...STEP_ORDER.map((step) => stepItem(step, state.steps[step])));
    const nodes: Node[] = [el(doc, "h2", `Progress for job ${jobId}`), list];
    if (state.error !== undefined) nodes.push(el(doc, "p", state.error, "step-reason"));
    if (state.verdict !== undefined) {
      const link = el(doc, "a", "View report", "button");
      link.href = `#/report/${encodeURIComponent(jobId)}`;
      nodes.push(link);
    }
    replaceContent(views.progress, ...nodes);
  };

  const openProgress = (jobId: string): void => {
    let state = initialProgress();
    renderProgress(jobId, state);
    const source = new env.EventSource(`/api/jobs/${encodeURIComponent(jobId)}/events`);
    let finished = false;
    const finish = (): void => {
      finished = true;
      source.close();
    };
    const apply = (message: Event): void => {
      const data = (message as MessageEvent<string>).data;
      if (typeof data !== "string") return;
      const event = JSON.parse(data) as JobEvent;
      state = progressReducer(state, event);
      renderProgress(jobId, state);
      if (event.type !== "step") finish();
    };
    for (const type of ["step", "done", "error"]) source.addEventListener(type, apply);
    source.addEventListener("error", () => {
      if (!finished) void pollHealth();
    });
    closeStream = finish;
  };

  const renderReport = (jobId: string, report: EquivalenceReport): void => {
    const view = reportView(report, jobId);
    const badge = el(doc, "div", view.verdictText, `verdict ${view.verdictClass}`);
    const head = el(doc, "tr");
    head.append(...["Property", "Cases", "Mismatches", "Timeouts", "CJS", "ESM"].map((h) => el(doc, "th", h)));
    const table = el(doc, "table");
    const body = el(doc, "tbody");
    for (const row of view.rows) {
      const tr = el(doc, "tr");
      const cells = [row.property, row.cases, row.mismatches, row.timeouts, row.cjs, row.esm];
      tr.append(...cells.map((c) => el(doc, "td", String(c))));
      body.append(tr);
    }
    const thead = el(doc, "thead");
    thead.append(head);
    table.append(thead, body);
    const excluded = el(doc, "ul");
    excluded.append(...view.excluded.map((e) => el(doc, "li", `${e.functionName}: ${e.reason}`)));
    const json = el(doc, "a", "Download JSON", "button");
    json.href = view.downloads.json;
    json.download = "equivalence-report.json";
    const markdown = el(doc, "a", "Download Markdown", "button");
    markdown.href = view.downloads.markdown;
    markdown.download = "equivalence-report.md";
    const coverage = el(doc, "p", view.coverage, "coverage");
    const nodes: Node[] = [
      el(doc, "h2", `Report for ${report.package.name}@${report.package.version}`),
      badge,
      coverage,
      table,
      el(doc, "h3", "Excluded functions"),
      view.excluded.length === 0 ? el(doc, "p", "None.", "muted") : excluded,
      el(doc, "p", `Seed: ${report.seed}`),
      el(doc, "p", view.disclaimer, "disclaimer"),
      json,
      markdown,
    ];
    replaceContent(views.report, ...nodes);
  };

  const loadReport = async (jobId: string): Promise<void> => {
    replaceContent(views.report, el(doc, "p", "Loading report...", "muted"));
    try {
      const res = await request(`/api/jobs/${encodeURIComponent(jobId)}/report.json`);
      if (!res.ok) {
        replaceContent(views.report, el(doc, "p", await apiError(res), "step-reason"));
        return;
      }
      renderReport(jobId, (await res.json()) as EquivalenceReport);
    } catch (e) {
      replaceContent(views.report, el(doc, "p", errorMessage(e), "step-reason"));
    }
  };

  const noJob = (section: HTMLElement, title: string): void =>
    replaceContent(section, el(doc, "h2", title), el(doc, "p", "No job selected. Resurrect a package from the Graveyard.", "muted"));

  const render = (): void => {
    closeStream?.();
    closeStream = undefined;
    const route = parseRoute(env.getHash());
    showView(route.view);
    if (route.view === "graveyard") return renderGraveyard();
    if (route.view === "progress") {
      return route.jobId === null ? noJob(views.progress, "Progress") : openProgress(route.jobId);
    }
    if (route.jobId === null) return noJob(views.report, "Report");
    void loadReport(route.jobId);
  };

  env.onHashChange(render);
  render();
  void pollHealth();
  setInterval(() => void pollHealth(), HEALTH_POLL_MS);
}

if (typeof document !== "undefined" && typeof window !== "undefined") {
  startApp({
    document,
    fetch: window.fetch.bind(window),
    EventSource: window.EventSource,
    getHash: () => window.location.hash,
    setHash: (hash) => {
      window.location.hash = hash;
    },
    onHashChange: (listener) => window.addEventListener("hashchange", listener),
  });
}
