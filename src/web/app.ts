/// <reference lib="dom" />
/** Dashboard entry point: hash routing, Graveyard, Progress_View, Report_View and the server health banner. */
import type { JobEvent, LogLevel } from "../pipeline/events.js";
import type { EquivalenceReport, StepName } from "../report/report.js";
import type { ScanResult } from "../scanner/scanner.js";
import type { JobSnapshot, JobSummary } from "../server/api-types.js";
import { badge, button, dataTable, gauge, logView, panel, svgEl, type BadgeTone, type GaugeTone } from "./components.js";
import { analyzeInstrument } from "./svg/analyze.js";
import { apparatusInstrument, apparatusText, chargeFraction } from "./svg/apparatus.js";
import { patchInstrument } from "./svg/patch.js";
import { proveInstrument, type HashState } from "./svg/prove.js";
import { emptyTable, failedExperiment, warmingMachine } from "./svg/states.js";
import { testInstrument } from "./svg/test.js";
import {
  anatomyFrom,
  apparatusState,
  busyMessage,
  controlsDisabled,
  describeApiError,
  describeStop,
  requestReducer,
  assemblyLine,
  gaugeMax,
  historyView,
  initialProgress,
  ledgerTotals,
  logLines,
  parsePlates,
  progressFromSnapshot,
  progressReducer,
  reportAvailability,
  reportView,
  sha256Hex,
  shelfJars,
  STEP_ORDER,
  stripChart,
  tombstonesFrom,
  validateResurrectForm,
  type ApiContext,
  type ApiFailure,
  type HistoryItemView,
  type JobRequest,
  type Plate,
  type PlateSlot,
  type PropertyDetailView,
  type ProgressState,
  type ReportView,
  type RequestAction,
  type RequestState,
  type SpecSummary,
  type TombstoneView,
} from "./view-models.js";

interface RunModel {
  jobId: string;
  packageSpec: string;
  progress: ProgressState;
  hasJob: boolean;
  report: EquivalenceReport | null;
  spec?: SpecSummary;
  hash: HashState;
  logEvents: JobEvent[];
  dropped: number;
  logNode?: HTMLElement;
}

type SnapshotResult = { kind: "ok"; snapshot: JobSnapshot } | { kind: "unknown" } | { kind: "error"; message: string };

const LOG_LEVELS: LogLevel[] = ["info", "warn", "error"];

function progressFromReport(report: EquivalenceReport): ProgressState {
  const stopped = report.stoppedAt ?? null;
  const stopIndex = stopped === null ? STEP_ORDER.length : STEP_ORDER.indexOf(stopped.step);
  const progress = initialProgress();
  STEP_ORDER.forEach((step, index) => {
    if (index < stopIndex) progress.steps[step] = { status: "succeeded" };
    else if (index === stopIndex && stopped !== null) progress.steps[step] = { status: "failed", reason: stopped.reason };
  });
  return { ...progress, verdict: report.verdict };
}

function totalsOf(report: EquivalenceReport): { cases: number; mismatches: number; timeouts: number } {
  return report.properties.reduce(
    (sum, p) => ({
      cases: sum.cases + p.casesRun,
      mismatches: sum.mismatches + p.mismatches,
      timeouts: sum.timeouts + p.timeouts,
    }),
    { cases: 0, mismatches: 0, timeouts: 0 },
  );
}

export const HEALTH_POLL_MS = 5000;

const STEP_TONE: Record<ProgressState["steps"][keyof ProgressState["steps"]]["status"], BadgeTone> = {
  pending: "neutral",
  running: "warn",
  succeeded: "pass",
  failed: "fail",
};

const VERDICT_TONE: Record<ReportView["verdictClass"], BadgeTone> = {
  "verdict-pass": "pass",
  "verdict-fail": "fail",
  "verdict-inconclusive": "warn",
};

export type Route =
  | { view: "graveyard"; focusForm: boolean }
  | { view: "progress"; jobId: string | null }
  | { view: "report"; jobId: string | null };

export interface AppEnv {
  document: Document;
  fetch: typeof fetch;
  EventSource: typeof EventSource;
  subtle?: Pick<SubtleCrypto, "digest">;
  getHash(): string;
  setHash(hash: string): void;
  onHashChange(listener: () => void): void;
}

export function parseRoute(hash: string): Route {
  const [, view, id] = hash.replace(/^#/, "").split("/");
  const jobId = id === undefined || id === "" ? null : decodeURIComponent(id);
  if (view === "progress") return { view, jobId };
  if (view === "report") return { view, jobId };
  return { view: "graveyard", focusForm: view === "graveyard" && id === "new" };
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

async function httpFailure(res: Response): Promise<ApiFailure> {
  let message = `Request failed with status ${res.status}.`;
  try {
    const body = (await res.json()) as { error?: string };
    message = body.error ?? message;
  } catch {
    message = `Request failed with status ${res.status}.`;
  }
  return { kind: "http", status: res.status, message };
}

async function apiError(res: Response, context: ApiContext): Promise<string> {
  return describeApiError(await httpFailure(res), context).message;
}

class NetworkError extends Error {}

export const PLATES_URL = "/assets/plates/plates.json";

export async function loadPlates(fetchFn: typeof fetch): Promise<Plate[]> {
  try {
    const res = await fetchFn(PLATES_URL);
    return res.ok ? parsePlates(await res.text()) : [];
  } catch {
    return [];
  }
}

export function plateFigure(doc: Document, plate: Plate): HTMLElement {
  const figure = el(doc, "figure", undefined, "plate");
  figure.setAttribute("data-slot", plate.slot);
  const img = el(doc, "img");
  img.src = `/assets/${plate.file}`;
  img.alt = plate.alt;
  const link = el(doc, "a", plate.source);
  link.href = plate.sourceUrl;
  link.rel = "noopener noreferrer";
  const caption = el(doc, "figcaption");
  caption.append(
    el(doc, "strong", plate.title),
    el(doc, "span", ` by ${plate.creator}. `),
    link,
    el(doc, "span", `. ${plate.rights}. ${plate.attribution}`),
  );
  figure.append(img, caption);
  return figure;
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
  const header = doc.getElementById("assembly-line");
  const stationList = el(doc, "ol", undefined, "stations");
  stationList.setAttribute("aria-label", "Assembly line");
  header?.append(stationList);
  let lineState = initialProgress();
  let hasJob = false;
  let generation = 0;
  let requests: RequestState = { scan: false, start: false };
  let busyHost: HTMLElement | null = null;
  let busyTargets: HTMLElement[] = [];
  let tombstoneButtons: HTMLElement[] = [];
  let figureCount = 0;
  let plates: Plate[] = [];

  const plateNodes = (slot: PlateSlot): Node[] =>
    plates.filter((p) => p.slot === slot).map((p) => plateFigure(doc, p));

  const stateBlock = (
    role: "status" | "alert",
    figure: (id: string, message: string) => SVGElement,
    message: string,
  ): HTMLElement => {
    const block = el(doc, "div", undefined, "state-block");
    block.setAttribute("role", role);
    figureCount += 1;
    block.append(figure(`state-figure-${figureCount}`, message), el(doc, "p", message, "state-message"));
    return block;
  };

  const busyBlock = (message: string): HTMLElement => {
    const block = stateBlock("status", (id, text) => svgEl(doc, warmingMachine({ id, message: text })), message);
    block.setAttribute("aria-busy", "true");
    return block;
  };

  const errorBlock = (message: string): HTMLElement =>
    stateBlock("alert", (id, text) => svgEl(doc, failedExperiment({ id, message: text })), message);

  const emptyBlock = (message: string): HTMLElement =>
    stateBlock("status", (id, text) => svgEl(doc, emptyTable({ id, message: text })), message);

  const syncBusy = (): void => {
    const disabled = controlsDisabled(requests);
    for (const control of [...busyTargets, ...tombstoneButtons]) {
      (control as HTMLInputElement | HTMLButtonElement).disabled = disabled;
      control.setAttribute("aria-busy", String(disabled));
    }
    const message = busyMessage(requests);
    busyHost?.replaceChildren(...(message === null ? [] : [busyBlock(message)]));
  };

  const applyBusy = (action: RequestAction): void => {
    requests = requestReducer(requests, action);
    syncBusy();
  };

  const guarded = async (kind: RequestAction["request"], work: () => Promise<void>): Promise<void> => {
    if (controlsDisabled(requests)) return;
    applyBusy({ type: "begin", request: kind });
    try {
      await work();
    } finally {
      applyBusy({ type: "end", request: kind });
    }
  };

  const runningJobLink = async (): Promise<HTMLElement | null> => {
    try {
      const res = await env.fetch("/api/jobs");
      if (!res.ok) return null;
      const summaries = (await res.json()) as JobSummary[];
      const running = Array.isArray(summaries) ? summaries.find((s) => s.status === "running") : undefined;
      if (running === undefined) return null;
      return button(doc, { label: `View running job ${running.package}`, href: `#/progress/${encodeURIComponent(running.jobId)}` });
    } catch {
      return null;
    }
  };

  const showFailure = async (status: HTMLElement, failure: ApiFailure, context: ApiContext): Promise<void> => {
    const notice = describeApiError(failure, context);
    const nodes: Node[] = [errorBlock(notice.message)];
    if (notice.kind === "job-running") {
      const link = await runningJobLink();
      if (link !== null) nodes.push(link);
    }
    status.replaceChildren(...nodes);
  };

  const showCaught = async (status: HTMLElement, e: unknown, context: ApiContext): Promise<void> => {
    if (e instanceof NetworkError) return showFailure(status, { kind: "network" }, context);
    status.replaceChildren(errorBlock(errorMessage(e)));
  };

  const renderLine = (): void => {
    if (header === null) return;
    const items = assemblyLine(lineState, hasJob).flatMap((station, index) => {
      const item = el(doc, "li", undefined, `station ${station.id} ${station.state}`);
      if (station.state === "active") item.setAttribute("aria-current", "step");
      if (station.id === "alive") item.setAttribute("data-lamp", station.state);
      if (index > 0) {
        const connector = el(doc, "span", undefined, "connector");
        connector.setAttribute("data-lit", String(station.connectorLit));
        connector.setAttribute("aria-hidden", "true");
        item.append(connector);
      }
      item.append(el(doc, "strong", station.label), el(doc, "span", station.statusText, "status"));
      return [item];
    });
    stationList.replaceChildren(...items);
  };

  const resetLine = (): void => {
    lineState = initialProgress();
    hasJob = false;
    renderLine();
  };

  const setReachable = (reachable: boolean): void => {
    banner.hidden = reachable;
  };

  const request = async (input: string, init?: RequestInit): Promise<Response> => {
    try {
      return await env.fetch(input, init);
    } catch (e) {
      setReachable(false);
      throw new NetworkError(describeApiError({ kind: "network" }, "load").message, { cause: e });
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

  const submitJob = (jobRequest: JobRequest, status: HTMLElement): Promise<void> =>
    guarded("start", async () => {
      status.replaceChildren();
      try {
        const res = await request("/api/jobs", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(jobRequest),
        });
        if (!res.ok) return await showFailure(status, await httpFailure(res), "start");
        const { jobId } = (await res.json()) as { jobId: string };
        env.setHash(`#/progress/${encodeURIComponent(jobId)}`);
      } catch (e) {
        await showCaught(status, e, "start");
      }
    });

  const specOf = (t: TombstoneView): string => (t.version === "unknown" ? t.name : `${t.name}@${t.version}`);

  const tombstoneCard = (t: TombstoneView, status: HTMLElement): HTMLElement => {
    const card = el(doc, "article", undefined, "tombstone");
    card.append(el(doc, "h3", t.name), el(doc, "p", `Version ${t.version}`), el(doc, "p", `Last published ${t.lastPublish}`));
    const reasons = el(doc, "p");
    for (const reason of t.reasons) reasons.append(badge(doc, reason, "neutral"));
    const resurrect = button(doc, { label: "Resurrect", onClick: () => void submitJob({ package: specOf(t) }, status) });
    tombstoneButtons.push(resurrect);
    card.append(reasons, resurrect);
    return card;
  };

  const renderTombstones = (container: HTMLElement, tombstones: TombstoneView[], status: HTMLElement): void => {
    tombstoneButtons = [];
    if (tombstones.length === 0) {
      replaceContent(container, emptyBlock("No dead packages were found."));
      return;
    }
    const grid = el(doc, "div", undefined, "graveyard-grid");
    grid.append(...tombstones.map((t) => tombstoneCard(t, status)));
    replaceContent(container, grid);
  };

  const scanFile = (file: File, results: HTMLElement, status: HTMLElement): Promise<void> =>
    guarded("scan", async () => {
      status.replaceChildren();
      try {
        const res = await request("/api/scan", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ filename: file.name, content: await file.text() }),
        });
        if (!res.ok) return await showFailure(status, await httpFailure(res), "scan");
        renderTombstones(results, tombstonesFrom((await res.json()) as ScanResult), status);
      } catch (e) {
        await showCaught(status, e, "scan");
      }
    });

  const formField = (label: string, id: string, hint?: string): { row: HTMLElement; input: HTMLInputElement; error: HTMLElement } => {
    const input = el(doc, "input");
    input.id = id;
    input.type = "text";
    const error = el(doc, "p", undefined, "step-reason");
    error.id = `${id}-error`;
    input.setAttribute("aria-describedby", error.id);
    const text = el(doc, "label", label);
    text.setAttribute("for", id);
    const row = el(doc, "div", undefined, "field");
    if (hint !== undefined) input.placeholder = hint;
    row.append(text, input, error);
    return { row, input, error };
  };

  const resurrectForm = (): { form: HTMLElement; packageInput: HTMLInputElement; submit: HTMLElement } => {
    const spec = formField("Package", "resurrect-package", "left-pad or left-pad@1.3.0");
    const seed = formField("Seed (optional)", "resurrect-seed");
    const runs = formField("Runs (optional)", "resurrect-runs");
    spec.input.required = true;
    const submit = button(doc, { label: "Resurrect" });
    submit.setAttribute("type", "submit");
    const form = el(doc, "form");
    form.noValidate = true;
    const status = el(doc, "div");
    form.append(spec.row, seed.row, runs.row, submit, status);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const result = validateResurrectForm({
        packageSpec: spec.input.value,
        seed: seed.input.value,
        runs: runs.input.value,
      });
      const errors = result.ok ? {} : result.errors;
      spec.error.textContent = errors.packageSpec ?? "";
      seed.error.textContent = errors.seed ?? "";
      runs.error.textContent = errors.runs ?? "";
      spec.input.setAttribute("aria-invalid", String(errors.packageSpec !== undefined));
      seed.input.setAttribute("aria-invalid", String(errors.seed !== undefined));
      runs.input.setAttribute("aria-invalid", String(errors.runs !== undefined));
      if (result.ok) void submitJob(result.request, status);
    });
    return { form, packageInput: spec.input, submit };
  };

  const ledgerTotalsRow = (summaries: JobSummary[]): string[] => {
    const t = ledgerTotals(summaries);
    return [
      "Totals",
      `${t.jobs} jobs, ${t.running} running, ${t.errors} errors`,
      `${t.passes} pass, ${t.failures} fail, ${t.inconclusive} inconclusive`,
      `${t.functionsCompared}/${t.functionsTotal} functions, ${t.cases} cases, ${t.mismatches} mismatches, ${t.timeouts} timeouts`,
    ];
  };

  const historyLinks = (item: HistoryItemView): HTMLElement => {
    const entry = el(doc, "li");
    entry.append(el(doc, "span", `${item.package} ${item.statusText}${item.verdictText === null ? "" : ` ${item.verdictText}`} ${item.startedAt} `));
    entry.append(button(doc, { label: `Progress of ${item.package}`, href: item.progressHref }));
    if (item.reportHref !== null) entry.append(button(doc, { label: `Report of ${item.package}`, href: item.reportHref }));
    return entry;
  };

  const specimenShelf = (summaries: JobSummary[]): HTMLElement => {
    const { jars, hidden } = shelfJars(summaries);
    const shelf = el(doc, "ul", undefined, "shelf");
    for (const jar of jars) {
      const item = el(doc, "li", undefined, `jar ${jar.state}`);
      item.append(button(doc, { label: `${jar.label} ${jar.verdictText}`, href: jar.href }));
      shelf.append(item);
    }
    const nodes: Node[] = [shelf];
    if (hidden > 0) nodes.push(el(doc, "p", `${hidden} more not shown`, "muted"));
    return panel(doc, { title: "Specimen shelf", headingLevel: 3 }, ...nodes);
  };

  const renderHistory = (container: HTMLElement, summaries: JobSummary[]): void => {
    if (summaries.length === 0) {
      replaceContent(container, emptyBlock("No jobs have run since the server started."));
      return;
    }
    const items = historyView(summaries);
    const ledger = dataTable(doc, {
      caption: "Ledger",
      columns: ["Package", "Status", "Verdict", "Started"],
      rows: items.map((i) => [i.package, i.statusText, i.verdictText ?? "", i.startedAt]),
      totals: ledgerTotalsRow(summaries),
    });
    const list = el(doc, "ul", undefined, "history-list");
    list.append(...items.map(historyLinks));
    replaceContent(
      container,
      panel(doc, { title: "Ledger", headingLevel: 3 }, ledger),
      panel(doc, { title: "History", headingLevel: 3 }, list),
      specimenShelf(summaries),
    );
  };

  const loadHistory = async (container: HTMLElement, isCurrent: () => boolean): Promise<void> => {
    try {
      const res = await request("/api/jobs");
      if (!res.ok) return;
      const summaries = (await res.json()) as JobSummary[];
      if (isCurrent() && Array.isArray(summaries)) renderHistory(container, summaries);
    } catch {
      return;
    }
  };

  const renderGraveyard = (focusForm: boolean): void => {
    const input = el(doc, "input");
    input.type = "file";
    input.id = "manifest-input";
    input.accept = ".json,.lock,.yaml,.yml";
    const label = el(doc, "label", "Scan a dependency manifest: ");
    label.append(input);
    const status = el(doc, "div");
    const results = el(doc, "div");
    results.id = "graveyard-results";
    const { form, packageInput, submit } = resurrectForm();
    const history = el(doc, "div");
    history.id = "graveyard-history";
    busyHost = el(doc, "div");
    busyTargets = [input, submit];
    replaceContent(views.graveyard, panel(doc, { title: "Graveyard" }, form, label, status, busyHost, results, history));
    renderTombstones(results, [], status);
    syncBusy();
    const generationAtOpen = generation;
    void loadHistory(history, () => generation === generationAtOpen);
    if (focusForm) packageInput.focus();
    input.addEventListener("change", () => {
      const file = input.files?.[0];
      if (file !== undefined) void scanFile(file, results, status);
    });
  };

  const stepItem = (
    name: StepName,
    state: ProgressState["steps"][keyof ProgressState["steps"]],
    packageSpec: string,
  ): HTMLElement => {
    const item = el(doc, "li", undefined, `step ${state.status}`);
    const status = el(doc, "p");
    status.append(badge(doc, state.status, STEP_TONE[state.status]));
    item.append(el(doc, "strong", name), status);
    if (state.status === "failed" && state.reason !== undefined) {
      const notice = describeStop({ step: name, reason: state.reason }, packageSpec);
      item.append(el(doc, "p", notice.message, `step-reason stop-notice stop-${notice.kind}`));
    }
    return item;
  };

  const downloadButton = (label: string, href: string, filename: string): HTMLElement => {
    const anchor = button(doc, { label, href }) as HTMLAnchorElement;
    anchor.href = href;
    anchor.download = filename;
    return anchor;
  };

  const verdictBadge = (view: ReportView): HTMLElement => {
    const shown = badge(doc, view.verdictText, VERDICT_TONE[view.verdictClass]);
    shown.className = `verdict ${view.verdictClass} ${shown.className}`;
    return shown;
  };

  const region = (title: string, className: string, ...children: Node[]): HTMLElement =>
    panel(doc, { title, headingLevel: 3, className }, ...children);

  const noData = (): HTMLElement => el(doc, "p", "No data yet.", "muted");

  const countGauge = (label: string, value: number, tone: GaugeTone): HTMLElement =>
    gauge(doc, { label, value, max: gaugeMax(value), tone });

  const apparatusRegion = (m: RunModel, state: ReturnType<typeof apparatusState>): HTMLElement => {
    const options = {
      id: "run-apparatus",
      state,
      progress: m.progress,
      ...(m.report === null ? {} : { functionsCompared: m.report.functionsCompared }),
    };
    return region(
      "Apparatus",
      "apparatus",
      svgEl(doc, apparatusInstrument(options)),
      el(doc, "p", apparatusText(options), "apparatus-state"),
      gauge(doc, { label: "Charge", value: Math.round(chargeFraction(state, m.progress) * 100), max: 100, unit: "%" }),
      ...plateNodes("apparatus"),
    );
  };

  const analyzeRegion = (m: RunModel): HTMLElement => {
    const anatomy = anatomyFrom(m.report, m.spec);
    const compared = m.report === null ? [noData()] : [
      gauge(doc, {
        label: "Functions_Compared",
        value: m.report.functionsCompared,
        max: m.report.functionsTotal,
        tone: m.report.functionsCompared === 0 ? "warn" : "pass",
      }),
    ];
    return region(
      "Analyze",
      "instrument analyze",
      svgEl(doc, analyzeInstrument({ id: "run-analyze", anatomy, status: m.progress.steps.analyze.status })),
      ...compared,
      ...plateNodes("analyze"),
    );
  };

  const testRegion = (m: RunModel): HTMLElement => {
    const chart = stripChart(m.report?.properties ?? []);
    const gauges = m.report === null ? [noData()] : (() => {
      const totals = totalsOf(m.report);
      return [
        countGauge("Cases", totals.cases, "brass"),
        countGauge("Mismatches", totals.mismatches, totals.mismatches > 0 ? "fail" : "pass"),
        countGauge("Timeout_Cases", totals.timeouts, totals.timeouts > 0 ? "warn" : "pass"),
      ];
    })();
    return region(
      "Test",
      "instrument test",
      svgEl(doc, testInstrument({ id: "run-test", chart, status: m.progress.steps.test.status })),
      ...gauges,
      ...plateNodes("test"),
    );
  };

  const notShown = (count: number, noun: string): HTMLElement[] =>
    count > 0 ? [el(doc, "p", `${count} more ${noun} not shown`, "muted not-shown")] : [];

  const propertyDetailBlock = (detail: PropertyDetailView): HTMLElement => {
    const block = el(doc, "details", undefined, "property-detail");
    block.append(
      el(doc, "summary", `${detail.functionName}: ${detail.mismatchCount} mismatches, ${detail.timeoutCount} timeouts`),
    );
    if (detail.mismatchCount > 0) {
      block.append(
        dataTable(doc, {
          caption: `Mismatches for ${detail.functionName}`,
          columns: ["Function", "Input", "Entry point", "Original_Version result", "Patched_Version result"],
          rows: detail.mismatches.map((m) => [m.functionName, m.input, m.entryPoint, m.originalResult, m.patchedResult]),
        }),
        ...notShown(detail.mismatchesNotShown, "mismatches"),
      );
    }
    if (detail.timeoutCount > 0) {
      const list = el(doc, "ul", undefined, "timeout-list");
      list.append(
        ...detail.timeouts.map((t) =>
          el(doc, "li", `${t.entryPoint}, Case ${t.caseIndex}, ${t.side} timed out (${t.reason})`),
        ),
      );
      block.append(el(doc, "p", `Timeout_Cases: ${detail.timeoutCount}`), list, ...notShown(detail.timeoutsNotShown, "timeout cases"));
    }
    return block;
  };

  const reportLinks = (): HTMLElement => {
    const links = el(doc, "p", undefined, "report-links");
    links.append(
      button(doc, { label: "Back to Graveyard", href: "#/graveyard" }),
      button(doc, { label: "Start a new resurrection", href: "#/graveyard/new" }),
    );
    return links;
  };

  const stopNoticeBlock = (report: EquivalenceReport, view: ReportView): HTMLElement => {
    const stop = report.stoppedAt as NonNullable<EquivalenceReport["stoppedAt"]>;
    const notice = describeStop(stop, report.package.name);
    const block = errorBlock(notice.message);
    block.classList.add("stop-notice", `stop-${notice.kind}`);
    block.append(el(doc, "p", `Verdict: ${view.verdictText}`, "verdict-line"), el(doc, "p", view.disclaimer, "disclaimer"));
    return block;
  };

  const reportDetails = (jobId: string, report: EquivalenceReport): Node[] => {
    const view = reportView(report, jobId);
    const table = dataTable(doc, {
      caption: "Property comparison",
      columns: ["Property", "Cases", "Mismatches", "Timeouts", "CJS", "ESM"],
      rows: view.rows.map((row) =>
        [row.property, row.cases, row.mismatches, row.timeouts, row.cjs, row.esm].map(String),
      ),
    });
    const excluded = el(doc, "ul");
    excluded.append(...view.excluded.map((e) => el(doc, "li", `${e.functionName}: ${e.reason}`)));
    const stopped = report.stoppedAt ? [stopNoticeBlock(report, view)] : [];
    return [
      ...stopped,
      panel(doc, { title: "Properties", headingLevel: 3 }, table),
      ...view.details.map(propertyDetailBlock),
      panel(
        doc,
        { title: "Excluded functions", headingLevel: 3 },
        view.excluded.length === 0 ? el(doc, "p", "None.", "muted") : excluded,
      ),
      panel(
        doc,
        { title: "Evidence", headingLevel: 3 },
        el(doc, "p", `Seed: ${report.seed}`),
        el(doc, "p", view.disclaimer, "disclaimer"),
        downloadButton("Download JSON", view.downloads.json, "equivalence-report.json"),
        downloadButton("Download Markdown", view.downloads.markdown, "equivalence-report.md"),
      ),
      reportLinks(),
    ];
  };

  const stepDetails = (m: RunModel): Node[] => {
    const list = el(doc, "ol", undefined, "steps");
    list.append(...STEP_ORDER.map((step) => stepItem(step, m.progress.steps[step], m.packageSpec)));
    const nodes: Node[] = [list];
    if (m.progress.error !== undefined) nodes.push(errorBlock(m.progress.error));
    if (m.progress.verdict !== undefined) {
      nodes.push(button(doc, { label: "View report", href: `#/report/${encodeURIComponent(m.jobId)}` }));
    }
    return nodes;
  };

  const checkedIn = <T extends string>(node: HTMLElement | undefined, group: string, all: readonly T[]): T[] =>
    node === undefined
      ? [...all]
      : Array.from(node.querySelectorAll<HTMLInputElement>(`input[name="${group}"]`))
          .filter((input) => input.checked)
          .map((input) => input.value as T);

  const buildLog = (m: RunModel): HTMLElement =>
    logView(doc, {
      lines: logLines(m.logEvents),
      levels: checkedIn(m.logNode, "log-level", LOG_LEVELS),
      steps: checkedIn<StepName>(m.logNode, "log-step", STEP_ORDER),
      dropped: m.dropped,
    });

  const logRegion = (m: RunModel): HTMLElement => {
    m.logNode ??= buildLog(m);
    return region("Log", "log", m.logNode);
  };

  const runRegions = (m: RunModel): Node[] => [
    apparatusRegion(m, apparatusState(m.progress, m.hasJob)),
    analyzeRegion(m),
    testRegion(m),
    region(
      "Patch",
      "instrument patch",
      svgEl(doc, patchInstrument({ id: "run-patch", step: m.progress.steps.patch })),
      ...plateNodes("patch"),
    ),
    region(
      "Prove",
      "instrument prove",
      svgEl(doc, proveInstrument({ id: "run-prove", report: m.report, hash: m.hash })),
      ...plateNodes("prove"),
    ),
    region("Details", "details", ...(m.report === null ? stepDetails(m) : reportDetails(m.jobId, m.report))),
    logRegion(m),
  ];

  const newModel = (jobId: string, packageSpec: string, progress: ProgressState, hasJob: boolean): RunModel => ({
    jobId,
    packageSpec,
    progress,
    hasJob,
    report: null,
    hash: { kind: "unavailable" },
    logEvents: [],
    dropped: 0,
  });

  const fetchSnapshot = async (jobId: string): Promise<SnapshotResult> => {
    const res = await request(`/api/jobs/${encodeURIComponent(jobId)}`);
    if (res.status === 404) return { kind: "unknown" };
    if (!res.ok) return { kind: "error", message: await apiError(res, "load") };
    return { kind: "ok", snapshot: (await res.json()) as JobSnapshot };
  };

  const unknownJob = (section: HTMLElement): void =>
    replaceContent(
      section,
      panel(
        doc,
        { title: "Unknown job" },
        errorBlock(describeApiError({ kind: "http", status: 404, message: "" }, "load").message),
        button(doc, { label: "Back to Graveyard", href: "#/graveyard" }),
      ),
    );

  const failedLoad = (section: HTMLElement, message: string): void => replaceContent(section, errorBlock(message));

  const computeHash = async (bytes: ArrayBuffer): Promise<HashState> => {
    if (env.subtle === undefined) return { kind: "unavailable" };
    try {
      return { kind: "ready", hex: await sha256Hex(bytes, env.subtle) };
    } catch {
      return { kind: "unavailable" };
    }
  };

  const fetchSpec = async (m: RunModel): Promise<void> => {
    try {
      const res = await request(`/api/jobs/${encodeURIComponent(m.jobId)}/behavior-spec`);
      const body = res.ok ? ((await res.json()) as Partial<SpecSummary>) : undefined;
      if (Array.isArray(body?.functions)) m.spec = { functions: body.functions };
    } catch {
      m.spec = undefined;
    }
  };

  /** Resolves to an error message when the report cannot be loaded. */
  const loadRunData = async (m: RunModel, rerender: () => void, isCurrent: () => boolean): Promise<string | undefined> => {
    const res = await request(`/api/jobs/${encodeURIComponent(m.jobId)}/report.json`);
    if (!res.ok) return apiError(res, "load");
    const bytes = await res.arrayBuffer();
    m.report = JSON.parse(new TextDecoder().decode(bytes)) as EquivalenceReport;
    m.progress = progressFromReport(m.report);
    m.hash = { kind: "computing" };
    if (!isCurrent()) return undefined;
    rerender();
    m.hash = await computeHash(bytes);
    if (!isCurrent()) return undefined;
    rerender();
    await fetchSpec(m);
    if (isCurrent()) rerender();
    return undefined;
  };

  const progressTitle = (jobId: string): HTMLElement => el(doc, "h2", `Progress for job ${jobId}`);

  const openProgress = async (jobId: string): Promise<void> => {
    resetLine();
    const generationAtOpen = generation;
    const isCurrent = (): boolean => generation === generationAtOpen;
    replaceContent(views.progress, busyBlock("Loading job..."));
    let result: SnapshotResult;
    try {
      result = await fetchSnapshot(jobId);
    } catch (e) {
      if (isCurrent()) failedLoad(views.progress, errorMessage(e));
      return;
    }
    if (!isCurrent()) return;
    if (result.kind === "unknown") return unknownJob(views.progress);
    if (result.kind === "error") return failedLoad(views.progress, result.message);
    lineState = progressFromSnapshot(result.snapshot);
    hasJob = true;
    renderLine();
    const model = newModel(jobId, result.snapshot.package, lineState, true);
    model.dropped = result.snapshot.logsDropped;
    const rerender = (): void => replaceContent(views.progress, progressTitle(jobId), ...runRegions(model));
    rerender();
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
      lineState = progressReducer(lineState, event);
      model.progress = lineState;
      if (event.type === "log") {
        model.logEvents.push(event);
        model.logNode = buildLog(model);
      }
      renderLine();
      rerender();
      if (event.type === "log" || event.type === "step") return;
      finish();
      void refreshDropped();
      if (event.type === "done") void loadRunData(model, rerender, isCurrent).catch(() => undefined);
    };
    const refreshDropped = async (): Promise<void> => {
      try {
        const latest = await fetchSnapshot(jobId);
        if (latest.kind !== "ok" || !isCurrent() || latest.snapshot.logsDropped === model.dropped) return;
        model.dropped = latest.snapshot.logsDropped;
        model.logNode = buildLog(model);
        rerender();
      } catch {
        return;
      }
    };
    for (const type of ["step", "log", "done", "error"]) source.addEventListener(type, apply);
    source.addEventListener("error", () => {
      if (!finished) void pollHealth();
    });
    closeStream = finish;
  };

  const loadReport = async (jobId: string): Promise<void> => {
    replaceContent(views.report, busyBlock("Loading report..."));
    const generationAtOpen = generation;
    const isCurrent = (): boolean => generation === generationAtOpen;
    let result: SnapshotResult;
    try {
      result = await fetchSnapshot(jobId);
    } catch (e) {
      if (isCurrent()) failedLoad(views.report, errorMessage(e));
      return;
    }
    if (!isCurrent()) return;
    if (result.kind === "unknown") return unknownJob(views.report);
    if (result.kind === "error") return failedLoad(views.report, result.message);
    const model = newModel(jobId, result.snapshot.package, initialProgress(), true);
    const availability = reportAvailability(result.snapshot);
    if (availability.kind === "not-ready") {
      return replaceContent(
        views.report,
        panel(
          doc,
          { title: "Report not ready" },
          el(doc, "p", availability.message),
          button(doc, { label: "View progress", href: availability.progressHref }),
        ),
      );
    }
    if (availability.kind === "failed") return failedLoad(views.report, availability.message);
    model.dropped = result.snapshot.logsDropped;
    const rerender = (): void => {
      const report = model.report;
      if (report === null) return;
      const view = reportView(report, jobId);
      lineState = model.progress;
      hasJob = true;
      renderLine();
      replaceContent(
        views.report,
        el(doc, "h2", `Report for ${report.package.name}@${report.package.version}`),
        verdictBadge(view),
        el(doc, "p", view.coverage, "coverage"),
        ...runRegions(model),
      );
    };
    try {
      const error = await loadRunData(model, rerender, isCurrent);
      if (error !== undefined && isCurrent()) failedLoad(views.report, error);
    } catch (e) {
      if (isCurrent()) failedLoad(views.report, errorMessage(e));
    }
  };

  const noJob = (section: HTMLElement, title: string): void =>
    replaceContent(section, panel(doc, { title }, emptyBlock("No job selected. Resurrect a package from the Graveyard.")));

  const render = (): void => {
    closeStream?.();
    closeStream = undefined;
    generation += 1;
    const route = parseRoute(env.getHash());
    showView(route.view);
    if (route.view === "graveyard") {
      resetLine();
      return renderGraveyard(route.focusForm);
    }
    if (route.view === "progress") {
      if (route.jobId === null) return noJob(views.progress, "Progress");
      void openProgress(route.jobId);
      return;
    }
    if (route.jobId === null) return noJob(views.report, "Report");
    void loadReport(route.jobId);
  };

  // The hash is the router, so following href="#main" would leave the current view.
  doc.getElementById("skip-link")?.addEventListener("click", (event) => {
    event.preventDefault();
    doc.getElementById("main")?.focus();
  });
  renderLine();
  env.onHashChange(render);
  render();
  void loadPlates(env.fetch).then((loaded) => {
    if (loaded.length === 0) return;
    plates = loaded;
    if (parseRoute(env.getHash()).view !== "graveyard") render();
  });
  void pollHealth();
  setInterval(() => void pollHealth(), HEALTH_POLL_MS);
}

if (typeof document !== "undefined" && typeof window !== "undefined") {
  startApp({
    document,
    fetch: window.fetch.bind(window),
    EventSource: window.EventSource,
    ...(window.crypto?.subtle === undefined ? {} : { subtle: window.crypto.subtle }),
    getHash: () => window.location.hash,
    setHash: (hash) => {
      window.location.hash = hash;
    },
    onHashChange: (listener) => window.addEventListener("hashchange", listener),
  });
}
