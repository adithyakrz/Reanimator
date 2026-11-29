/// <reference lib="dom" />
/** Dashboard entry point: hash routing, the landing page, the Resurrect and Scan screens, Progress_View, Report_View and the server health banner. */
import type { JobEvent, LogLevel } from "../pipeline/events.js";
import type { EquivalenceReport, StepName } from "../report/report.js";
import type { ScanResult } from "../scanner/scanner.js";
import type { DeliverableView, JobSnapshot, JobSummary } from "../server/api-types.js";
import { revivedView } from "./revived-view.js";
import { badge, button, clockTime, dataTable, frame, gauge, logView, panel, svgEl, type BadgeTone, type GaugeTone, type TableCell } from "./components.js";
import { analyzeInstrument } from "./svg/analyze.js";
import { apparatusInstrument, apparatusText } from "./svg/apparatus.js";
import { jarGlyph } from "./svg/jar.js";
import { gravestone, skull, type GraveState } from "./svg/ornaments.js";
import { patchInstrument } from "./svg/patch.js";
import { proveInstrument, type HashState } from "./svg/prove.js";
import { emptyTable, failedExperiment, warmingMachine } from "./svg/states.js";
import { testInstrument } from "./svg/test.js";
import {
  anatomyFrom,
  apparatusCause,
  apparatusState,
  comparisonCounts,
  mismatchSamples,
  plainTerms,
  RESULT_LABEL,
  STAGE_STATE_LABEL,
  STATUS_LABEL,
  verdictBanner,
  busyMessage,
  controlsDisabled,
  describeApiError,
  describeStop,
  elapsedMs,
  formatDuration,
  jobEnded,
  latestLogLine,
  requestReducer,
  runFailure,
  STAGE_ACTIVITY,
  stageCardState,
  stageDurationMs,
  stageSummary,
  stageTimings,
  STEP_LABEL,
  assemblyLine,
  historyView,
  initialProgress,
  labStatusText,
  fullTimestamp,
  ledgerSummary,
  ledgerTotals,
  logLines,
  NO_VERDICT_TEXT,
  relativeTime,
  shelfGauges,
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
  type MismatchView,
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
  events: JobEvent[];
  startedAt: string;
  ended: boolean;
  tickers: (() => void)[];
  dropped: number;
  logNode?: HTMLElement;
  /** Undefined until a finished snapshot has been read. */
  deliverable?: DeliverableView | null;
}

const COMPARISON_ID = "original-vs-patched";

type SnapshotResult = { kind: "ok"; snapshot: JobSnapshot } | { kind: "unknown" } | { kind: "error"; message: string };

const LOG_LEVELS: LogLevel[] = ["info", "warn", "error"];

const GRAVE_STATE: Record<ProgressState["steps"][StepName]["status"], GraveState> = {
  pending: "dormant",
  running: "running",
  succeeded: "succeeded",
  failed: "failed",
};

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

export const HEALTH_POLL_MS = 5000;
export const CLOCK_TICK_MS = 1000;
export const LEDGER_TICK_MS = 60_000;
export const LEDGER_COLUMNS = ["Package", "Status", "Verdict", "When", "View"] as const;
const RESURRECT_LABEL = "Resurrect";
const STARTING_LABEL = "Starting…";

const TIMEOUT_REASON = { "per-call": "per call", overall: "overall limit" } as const;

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
  | { view: "landing" }
  | { view: "resurrect" }
  | { view: "scan" }
  | { view: "progress"; jobId: string | null }
  | { view: "report"; jobId: string | null };

export interface AppEnv {
  document: Document;
  fetch: typeof fetch;
  EventSource: typeof EventSource;
  subtle?: Pick<SubtleCrypto, "digest">;
  clipboard?: Pick<Clipboard, "writeText">;
  getHash(): string;
  setHash(hash: string): void;
  onHashChange(listener: () => void): void;
  now?: () => number;
}

export function parseRoute(hash: string): Route {
  const [, view, id] = hash.replace(/^#/, "").split("/");
  const jobId = id === undefined || id === "" ? null : decodeURIComponent(id);
  if (view === "progress") return { view, jobId };
  if (view === "report") return { view, jobId };
  if (view === "scan") return { view };
  // #/graveyard and #/graveyard/new were the form addresses before the landing page was split off.
  if (view === "resurrect" || view === "graveyard") return { view: "resurrect" };
  return { view: "landing" };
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

const HOW_IT_WORKS: { glyph: StepName; title: string; stages: string; text: string }[] = [
  {
    glyph: "analyze",
    title: "Exhume",
    stages: "Analyze",
    text: "Reanimator fetches the package from the npm registry and finds every exported function it can call.",
  },
  {
    glyph: "patch",
    title: "Stitch",
    stages: "Test and Patch",
    text: "It writes seeded property tests and input generators for those functions, then patches a separate copy of the package.",
  },
  {
    glyph: "prove",
    title: "Prove",
    stages: "Prove",
    text: "The original and the patched copy run on identical seeded random inputs through CommonJS and ESM. The equivalence report counts every mismatch and timeout.",
  },
];

const LANDING_NOTE =
  "A pass needs at least one function compared. Random testing is evidence, not formal proof, and every report says so.";
const CTA_TEXT =
  "Bring one package back by name, or scan a package.json or package-lock.json to find the abandoned packages you depend on.";
const RESURRECT_TEXT =
  "Name an npm package, optionally with a version. A seed repeats the same random inputs; runs sets the cases per property.";
const SCAN_TEXT =
  "Choose a package.json or package-lock.json. Reanimator looks up each dependency in the npm registry and lays out the deprecated ones and those with no release in two years.";

export function startApp(env: AppEnv): void {
  const doc = env.document;
  const byId = (id: string): HTMLElement => {
    const node = doc.getElementById(id);
    if (node === null) throw new Error(`Missing element #${id}`);
    return node;
  };
  const banner = byId("server-banner");
  const views = {
    landing: byId("view-landing"),
    resurrect: byId("view-resurrect"),
    scan: byId("view-scan"),
    progress: byId("view-progress"),
    report: byId("view-report"),
  };
  let closeStream: (() => void) | undefined;
  let stopViewClock: (() => void) | undefined;
  const now = env.now ?? (() => Date.now());
  const header = doc.getElementById("assembly-line");
  const stationList = el(doc, "ol", undefined, "stations");
  stationList.setAttribute("aria-label", "Assembly line");
  const labLabel = el(doc, "p", labStatusText(null, ""), "lab-state");
  labLabel.setAttribute("role", "status");
  labLabel.setAttribute("aria-live", "polite");
  const labStatus = el(doc, "div", undefined, "lab-status");
  labStatus.append(labLabel, stationList);
  header?.append(labStatus);
  let lineState = initialProgress();
  let activePackage: string | null = null;
  let streamJobId: string | null = null;
  let labCheck = 0;
  let generation = 0;
  let requests: RequestState = { scan: false, start: false };
  let busyHost: HTMLElement | null = null;
  let busyTargets: HTMLElement[] = [];
  let tombstoneButtons: HTMLElement[] = [];
  let startTrigger: HTMLElement | null = null;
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
    if (startTrigger !== null) startTrigger.textContent = requests.start ? STARTING_LABEL : RESURRECT_LABEL;
    if (!requests.start) startTrigger = null;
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
    const active = activePackage !== null;
    labStatus.setAttribute("data-active", String(active));
    const text = labStatusText(active ? lineState : null, activePackage ?? "");
    if (labLabel.textContent !== text) labLabel.textContent = text;
    stationList.hidden = !active;
    if (!active) {
      stationList.replaceChildren();
      return;
    }
    const items = assemblyLine(lineState, true).flatMap((station, index) => {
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

  const showIdle = (): void => {
    lineState = initialProgress();
    activePackage = null;
    renderLine();
  };

  const showActive = (progress: ProgressState, packageSpec: string): void => {
    lineState = progress;
    activePackage = packageSpec;
    renderLine();
  };

  const checkLab = async (): Promise<void> => {
    if (streamJobId !== null) return;
    labCheck += 1;
    const check = labCheck;
    const isCurrent = (): boolean => check === labCheck && streamJobId === null;
    try {
      const res = await env.fetch("/api/jobs");
      if (!res.ok) return;
      const summaries = (await res.json()) as JobSummary[];
      const running = Array.isArray(summaries) ? summaries.find((s) => s.status === "running") : undefined;
      if (running === undefined) {
        if (isCurrent()) showIdle();
        return;
      }
      const snap = await env.fetch(`/api/jobs/${encodeURIComponent(running.jobId)}`);
      if (!snap.ok) return;
      const snapshot = (await snap.json()) as JobSnapshot;
      if (!isCurrent()) return;
      if (snapshot.status === "running") showActive(progressFromSnapshot(snapshot), snapshot.package);
      else showIdle();
    } catch {
      return;
    }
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

  const hero = doc.getElementById("hero");
  const showView = (name: keyof typeof views): void => {
    for (const [key, section] of Object.entries(views)) section.hidden = key !== name;
    if (hero !== null) hero.hidden = name !== "landing";
  };

  const submitJob = (jobRequest: JobRequest, status: HTMLElement, trigger: HTMLElement): Promise<void> => {
    if (!controlsDisabled(requests)) startTrigger = trigger;
    return guarded("start", async () => {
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
  };

  const specOf = (t: TombstoneView): string => (t.version === "unknown" ? t.name : `${t.name}@${t.version}`);

  const tombstoneCard = (t: TombstoneView, status: HTMLElement): HTMLElement => {
    const card = el(doc, "article", undefined, "tombstone");
    card.append(frame(doc, false), svgEl(doc, gravestone("analyze", "dormant")), el(doc, "h3", t.name), el(doc, "p", `Version ${t.version}`), el(doc, "p", `Last published ${t.lastPublish}`));
    const reasons = el(doc, "p");
    for (const reason of t.reasons) reasons.append(badge(doc, reason, "neutral"));
    const resurrect: HTMLElement = button(doc, {
      label: RESURRECT_LABEL,
      onClick: () => void submitJob({ package: specOf(t) }, status, resurrect),
    });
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
    const submit = button(doc, { label: RESURRECT_LABEL });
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
      if (result.ok) void submitJob(result.request, status, submit);
    });
    return { form, packageInput: spec.input, submit };
  };

  const verdictCell = (item: HistoryItemView): HTMLElement => {
    if (item.verdictText !== null && item.verdictClass !== null) return badge(doc, item.verdictText, VERDICT_TONE[item.verdictClass]);
    return el(doc, "span", item.statusText === "Running" ? NO_VERDICT_TEXT.running : NO_VERDICT_TEXT.error, "muted");
  };

  const whenCell = (item: HistoryItemView, clocks: (() => void)[]): HTMLElement => {
    const time = el(doc, "time", relativeTime(item.startedAt, now()));
    time.setAttribute("datetime", item.startedAt);
    time.setAttribute("title", fullTimestamp(item.startedAt));
    clocks.push(() => {
      const next = relativeTime(item.startedAt, now());
      if (time.textContent !== next) time.textContent = next;
    });
    return time;
  };

  const viewLinks = (item: HistoryItemView): HTMLElement => {
    const links = el(doc, "span", undefined, "ledger-links");
    const link = (label: string, href: string): HTMLElement => {
      const anchor = button(doc, { label, href, tone: "quiet" });
      anchor.setAttribute("aria-label", `${label} of ${item.package}`);
      return anchor;
    };
    links.append(link("Progress", item.progressHref));
    if (item.reportHref !== null) links.append(link("Report", item.reportHref));
    return links;
  };

  const ledgerRow = (item: HistoryItemView, clocks: (() => void)[]): TableCell[] => [
    el(doc, "span", item.package, "pkg-name"),
    item.statusText,
    verdictCell(item),
    whenCell(item, clocks),
    viewLinks(item),
  ];

  const startLedgerClock = (clocks: (() => void)[], isCurrent: () => boolean): void => {
    stopViewClock?.();
    const timer = setInterval(() => {
      if (!isCurrent()) return stopViewClock?.();
      for (const update of clocks) update();
    }, LEDGER_TICK_MS);
    stopViewClock = () => {
      clearInterval(timer);
      stopViewClock = undefined;
    };
  };

  const specimenShelf = (summaries: JobSummary[]): HTMLElement => {
    const { jars, hidden } = shelfJars(summaries);
    const dials = el(doc, "div", undefined, "shelf-dials");
    for (const g of shelfGauges(ledgerTotals(summaries))) {
      dials.append(gauge(doc, { label: g.label, value: g.value, max: g.max, tone: g.tone, valueText: g.valueText }));
    }
    const shelf = el(doc, "ul", undefined, "shelf");
    for (const jar of jars) {
      const item = el(doc, "li", undefined, `jar ${jar.state}`);
      const link = button(doc, { label: jar.label, href: jar.href, tone: "quiet" });
      link.className = "jar-link-label";
      link.setAttribute("aria-label", `${jar.label} ${jar.verdictText}`);
      item.append(svgEl(doc, jarGlyph(jar.state)), link, el(doc, "span", jar.verdictText, "jar-state"));
      shelf.append(item);
    }
    const nodes: Node[] = [dials, shelf];
    if (hidden > 0) nodes.push(el(doc, "p", `${hidden} more not shown`, "muted"));
    return panel(doc, { title: "Specimen shelf", headingLevel: 3, className: "specimen-shelf" }, ...nodes);
  };
  const renderHistory = (container: HTMLElement, summaries: JobSummary[], isCurrent: () => boolean): void => {
    if (summaries.length === 0) {
      replaceContent(container, emptyBlock("No jobs have run since the server started."));
      return;
    }
    const clocks: (() => void)[] = [];
    const ledger = dataTable(doc, {
      caption: "Jobs since the server started, newest first",
      hideCaption: true,
      stacked: true,
      className: "ledger-table",
      columns: [...LEDGER_COLUMNS],
      rows: historyView(summaries).map((item) => ledgerRow(item, clocks)),
    });
    replaceContent(
      container,
      panel(
        doc,
        { title: "Ledger", headingLevel: 3, className: "ledger" },
        el(doc, "p", ledgerSummary(ledgerTotals(summaries)), "ledger-summary"),
        ledger,
      ),
      specimenShelf(summaries),
    );
    startLedgerClock(clocks, isCurrent);
  };

  const loadHistory = async (container: HTMLElement, isCurrent: () => boolean): Promise<void> => {
    try {
      const res = await request("/api/jobs");
      if (!res.ok) return;
      const summaries = (await res.json()) as JobSummary[];
      if (isCurrent() && Array.isArray(summaries)) renderHistory(container, summaries, isCurrent);
    } catch {
      return;
    }
  };

  const howStep = (item: (typeof HOW_IT_WORKS)[number], index: number): HTMLElement => {
    const step = el(doc, "li", undefined, "how-step");
    step.append(
      frame(doc, false),
      svgEl(doc, gravestone(item.glyph, "dormant")),
      el(doc, "p", `Step ${index + 1}`, "how-numeral"),
      el(doc, "h3", item.title),
      el(doc, "p", item.stages, "how-stages"),
      el(doc, "p", item.text),
    );
    return step;
  };

  const renderLanding = (): void => {
    const steps = el(doc, "ol", undefined, "how-steps");
    steps.append(...HOW_IT_WORKS.map(howStep));
    const actions = el(doc, "p", undefined, "cta-actions");
    actions.append(
      button(doc, { label: "Resurrect a package", href: "#/resurrect" }),
      button(doc, { label: "Scan a manifest", href: "#/scan", tone: "quiet" }),
    );
    replaceContent(
      views.landing,
      panel(doc, { title: "How it works", className: "how-it-works" }, steps, el(doc, "p", LANDING_NOTE, "how-note")),
      panel(doc, { title: "Raise the dead", className: "closing-cta" }, el(doc, "p", CTA_TEXT, "cta-text"), actions),
    );
  };

  const renderResurrect = (): void => {
    const { form, packageInput, submit } = resurrectForm();
    const history = el(doc, "div", undefined, "lab-records");
    history.id = "resurrect-history";
    busyHost = el(doc, "div");
    busyTargets = [submit];
    tombstoneButtons = [];
    replaceContent(
      views.resurrect,
      panel(doc, { title: "Resurrect a package", className: "flow" }, el(doc, "p", RESURRECT_TEXT, "flow-lede"), form, busyHost),
      history,
    );
    syncBusy();
    const generationAtOpen = generation;
    void loadHistory(history, () => generation === generationAtOpen);
    packageInput.focus();
  };

  const filePicker = (): { picker: HTMLElement; input: HTMLInputElement; fileName: HTMLElement } => {
    const input = el(doc, "input", undefined, "file-input");
    input.type = "file";
    input.id = "manifest-input";
    input.accept = ".json,application/json";
    const fileName = el(doc, "span", "No file chosen", "file-name");
    fileName.id = "manifest-file-name";
    input.setAttribute("aria-describedby", fileName.id);
    const choose = el(doc, "label", "Choose a manifest", "btn file-button");
    choose.setAttribute("for", input.id);
    const picker = el(doc, "div", undefined, "file-picker");
    picker.append(input, choose, fileName);
    return { picker, input, fileName };
  };

  const renderScan = (): void => {
    const { picker, input, fileName } = filePicker();
    const status = el(doc, "div");
    const results = el(doc, "div");
    results.id = "scan-results";
    busyHost = el(doc, "div");
    busyTargets = [input];
    tombstoneButtons = [];
    replaceContent(
      views.scan,
      panel(doc, { title: "Scan a manifest", className: "flow" }, el(doc, "p", SCAN_TEXT, "flow-lede"), picker, status, busyHost),
      panel(doc, { title: "Dead packages", headingLevel: 3, className: "scan-results" }, results),
    );
    replaceContent(results, emptyBlock("No manifest scanned yet. Choose a package.json or package-lock.json to search it for dead packages."));
    syncBusy();
    input.focus();
    input.addEventListener("change", () => {
      const file = input.files?.[0];
      if (file === undefined) return;
      fileName.textContent = file.name;
      void scanFile(file, results, status);
    });
  };

  const stepItem = (
    name: StepName,
    state: ProgressState["steps"][keyof ProgressState["steps"]],
    packageSpec: string,
  ): HTMLElement => {
    const item = el(doc, "li", undefined, `step ${state.status}`);
    const status = el(doc, "p");
    status.append(badge(doc, STATUS_LABEL[state.status], STEP_TONE[state.status]));
    item.append(svgEl(doc, gravestone(name, GRAVE_STATE[state.status])), el(doc, "strong", STEP_LABEL[name]), status);
    if (state.status === "failed" && state.reason !== undefined) {
      const notice = describeStop({ step: name, reason: state.reason }, packageSpec);
      item.append(el(doc, "p", notice.message, `step-reason stop-notice stop-${notice.kind}`));
    }
    return item;
  };

  const downloadButton = (label: string, href: string, filename: string, tone: "primary" | "quiet" = "quiet"): HTMLElement => {
    const anchor = button(doc, { label, href, tone }) as HTMLAnchorElement;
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

  const noData = (m: RunModel): HTMLElement =>
    el(
      doc,
      "p",
      m.progress.error === undefined ? "Fills in when Prove finishes." : "No data: the run failed before a report was written.",
      "muted pending-note",
    );

  const proportionGauge = (label: string, value: number, max: number, noun: string, tone: GaugeTone): HTMLElement =>
    gauge(doc, { label, value, max, tone, valueText: `${value} of ${max} ${noun}` });

  const gaugeRow = (nodes: HTMLElement[]): HTMLElement => {
    const row = el(doc, "div", undefined, "gauge-row");
    row.append(...nodes);
    return row;
  };

  const testGauges = (report: EquivalenceReport): HTMLElement[] => {
    const c = comparisonCounts(report);
    if (c.functions === 0) return [el(doc, "p", "Nothing was compared.", "muted pending-note")];
    const passed = c.functions - c.failingFunctions;
    const comparisons = c.comparisons === 1 ? "comparison" : "comparisons";
    return [
      proportionGauge("Properties passed", passed, c.functions, c.functions === 1 ? "property" : "properties", passed === c.functions ? "pass" : "fail"),
      proportionGauge("Mismatches", c.mismatches, c.comparisons, comparisons, c.mismatches > 0 ? "fail" : "pass"),
      proportionGauge("Timeout cases", c.timeouts, c.comparisons, comparisons, c.timeouts > 0 ? "warn" : "pass"),
    ];
  };

  const latestLine = (m: RunModel): HTMLElement[] => {
    const line = latestLogLine(m.logEvents);
    if (line === null) return [];
    const time = clockTime(line.at);
    const node = el(doc, "p", undefined, "latest-log");
    node.setAttribute("data-level", line.level);
    node.setAttribute("title", `${time} ${STEP_LABEL[line.step]} ${line.message}`);
    node.append(el(doc, "time", time), el(doc, "span", ` ${STEP_LABEL[line.step]} `, "latest-step"), el(doc, "span", line.message));
    return [node];
  };

  const ticking = (m: RunModel, node: HTMLElement, text: () => string): HTMLElement => {
    node.textContent = text();
    m.tickers.push(() => {
      const next = text();
      if (node.textContent !== next) node.textContent = next;
    });
    return node;
  };

  const elapsedClock = (m: RunModel): HTMLElement => {
    const holder = el(doc, "p", undefined, "run-elapsed");
    const label = el(doc, "span", "Elapsed", "run-elapsed-label");
    figureCount += 1;
    label.id = `run-elapsed-${figureCount}`;
    const value = el(doc, "span", undefined, "run-elapsed-value");
    value.setAttribute("role", "timer");
    value.setAttribute("aria-live", "off");
    value.setAttribute("aria-labelledby", label.id);
    holder.append(label, " ", ticking(m, value, () => {
      const ms = elapsedMs(m.startedAt, m.events, m.ended, Date.now());
      return ms === null ? "" : formatDuration(ms);
    }));
    return holder;
  };

  const stageResult = (m: RunModel, step: StepName): HTMLElement[] => {
    const status = m.progress.steps[step].status;
    if (status === "pending") return [];
    if (status === "running") return [el(doc, "p", STAGE_ACTIVITY[step], "stage-activity")];
    const summary = stageSummary(step, m.logEvents);
    if (summary.lines.length === 0 && summary.notShown.length === 0) return [];
    const list = el(doc, "ul", undefined, "stage-lines");
    for (const line of summary.lines) {
      const item = el(doc, "li", line.message);
      item.setAttribute("data-level", line.level);
      list.append(item);
    }
    for (const note of summary.notShown) list.append(el(doc, "li", note, "stage-more"));
    return [list];
  };

  const stageCard = (m: RunModel, step: StepName, timing: ReturnType<typeof stageTimings>[StepName]): HTMLElement => {
    const status = m.progress.steps[step].status;
    const state = stageCardState(status);
    const card = el(doc, "li", undefined, "stage-card");
    card.setAttribute("data-state", state);
    if (state === "active") card.setAttribute("aria-current", "step");
    const head = el(doc, "div", undefined, "stage-head");
    const names = el(doc, "p", undefined, "stage-names");
    names.append(el(doc, "strong", STEP_LABEL[step], "stage-name"), el(doc, "span", STAGE_STATE_LABEL[state], "stage-state"));
    head.append(svgEl(doc, gravestone(step, GRAVE_STATE[status])), names);
    const duration = (): string => {
      const ms = stageDurationMs(m.progress.steps[step].status, timing, Date.now());
      return ms === null ? "" : formatDuration(ms);
    };
    if (duration() !== "") names.append(ticking(m, el(doc, "span", undefined, "stage-time"), duration));
    card.append(head, ...stageResult(m, step));
    return card;
  };

  const failureSkull = (): SVGElement =>
    svgEl(doc, {
      tag: "svg",
      attrs: { viewBox: "0 0 26 28", width: 34, height: 37, class: "failure-skull", "aria-hidden": "true", focusable: "false" },
      children: [skull(1, 1, 1, "grave-skull")],
    });

  const failureBlock = (m: RunModel): HTMLElement[] => {
    const failure = runFailure(m.progress, m.packageSpec);
    if (failure === null) return [];
    const block = el(doc, "div", undefined, `run-failure failure-${failure.kind}`);
    block.setAttribute("role", "alert");
    const links = el(doc, "p", undefined, "run-failure-links");
    if (m.report !== null || m.progress.verdict !== undefined) {
      links.append(button(doc, { label: "View report", href: `#/report/${encodeURIComponent(m.jobId)}`, tone: "quiet" }));
    }
    links.append(button(doc, { label: "Start a new resurrection", href: "#/resurrect" }));
    block.append(failureSkull(), el(doc, "p", failure.text, "run-failure-text"), links);
    return [block];
  };

  const liveRun = (m: RunModel): HTMLElement => {
    m.tickers = [];
    const timings = stageTimings(m.events);
    const stages = el(doc, "ol", undefined, "stage-cards");
    stages.setAttribute("aria-label", "Stages");
    stages.append(...STEP_ORDER.map((step) => stageCard(m, step, timings[step])));
    return panel(doc, { title: `Reviving ${m.packageSpec}`, className: "live-run" }, elapsedClock(m), stages, ...failureBlock(m));
  };

  const apparatusRegion = (m: RunModel, state: ReturnType<typeof apparatusState>): HTMLElement => {
    const options = {
      id: "run-apparatus",
      state,
      progress: m.progress,
      ...(m.report === null ? {} : { functionsCompared: m.report.functionsCompared, cause: apparatusCause(m.report) }),
    };
    return region(
      "Apparatus",
      "apparatus",
      svgEl(doc, apparatusInstrument(options)),
      el(doc, "p", apparatusText(options), "apparatus-state"),
      ...latestLine(m),
      ...plateNodes("apparatus"),
    );
  };

  const analyzeRegion = (m: RunModel): HTMLElement => {
    const anatomy = anatomyFrom(m.report, m.spec);
    const compared = m.report === null ? [noData(m)] : [
      proportionGauge(
        "Functions compared",
        m.report.functionsCompared,
        m.report.functionsTotal,
        m.report.functionsTotal === 1 ? "function" : "functions",
        m.report.functionsCompared === 0 ? "warn" : "pass",
      ),
    ];
    return region(
      "Analyze",
      "instrument analyze",
      svgEl(doc, analyzeInstrument({ id: "run-analyze", anatomy, status: m.progress.steps.analyze.status })),
      gaugeRow(compared),
      ...plateNodes("analyze"),
    );
  };

  const testRegion = (m: RunModel): HTMLElement => {
    const chart = stripChart(m.report?.properties ?? []);
    const gauges = m.report === null ? [noData(m)] : testGauges(m.report);
    return region(
      "Test",
      "instrument test",
      svgEl(doc, testInstrument({ id: "run-test", chart, status: m.progress.steps.test.status })),
      gaugeRow(gauges),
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
          columns: ["Function", "Input", "Entry point", "Original output", "Patched output"],
          rows: detail.mismatches.map((m) => [m.functionName, m.input, m.entryPoint, m.originalResult, m.patchedResult]),
          className: "value-table",
        }),
        ...notShown(detail.mismatchesNotShown, "mismatches"),
      );
    }
    if (detail.timeoutCount > 0) {
      const list = el(doc, "ul", undefined, "timeout-list");
      list.append(
        ...detail.timeouts.map((t) =>
          el(doc, "li", `${t.entryPoint}, case ${t.caseIndex}: the ${t.side.toLowerCase()} timed out (${TIMEOUT_REASON[t.reason]})`),
        ),
      );
      block.append(el(doc, "p", `Timeout cases: ${detail.timeoutCount}`), list, ...notShown(detail.timeoutsNotShown, "timeout cases"));
    }
    return block;
  };

  const functionCell = (m: MismatchView): HTMLElement => {
    const holder = el(doc, "span", undefined, "function-cell");
    holder.append(el(doc, "span", m.functionName, "value"), " ", el(doc, "span", m.entryPoint, "entry-label"));
    return holder;
  };

  const comparisonRegion = (report: EquivalenceReport): HTMLElement => {
    const samples = mismatchSamples(report);
    const timeouts = comparisonCounts(report).timeouts;
    let body: HTMLElement;
    if (report.stoppedAt || report.functionsCompared === 0) {
      body = emptyBlock("Nothing was compared.");
    } else if (samples.total === 0) {
      body = emptyBlock(
        timeouts === 0
          ? "No mismatches: the original and patched versions returned the same results for every compared input."
          : `No mismatches, but ${timeouts} ${timeouts === 1 ? "comparison" : "comparisons"} timed out. The timeouts are listed under All mismatch details by function.`,
      );
    } else {
      body = dataTable(doc, {
        caption: `Showing ${samples.shown} of ${samples.total} mismatches`,
        columns: ["Function", "Input", "Original output", "Patched output"],
        rows: samples.rows.map((m) => [functionCell(m), m.input, m.originalResult, m.patchedResult]),
        className: "value-table comparison-table",
      });
    }
    const section = region("Original vs Patched", "comparison", body);
    section.id = COMPARISON_ID;
    section.setAttribute("tabindex", "-1");
    return section;
  };

  const bannerBlock = (report: EquivalenceReport): HTMLElement => {
    const banner = verdictBanner(report);
    const block = el(doc, "div", undefined, "verdict-banner");
    block.setAttribute("data-verdict", banner.verdictText.toLowerCase());
    const summary = el(doc, "p", undefined, "verdict-summary");
    summary.append(el(doc, "strong", banner.verdictText, `verdict-word ${banner.verdictClass}`), `: ${banner.body}`);
    block.append(summary, el(doc, "p", banner.method, "verdict-method"));
    return block;
  };

  const reportLinks = (): HTMLElement => {
    const links = el(doc, "p", undefined, "report-links");
    links.append(
      button(doc, { label: "Back to the ledger", href: "#/resurrect", tone: "quiet" }),
      button(doc, { label: "Start a new resurrection", href: "#/resurrect" }),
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

  const selectText = (node: HTMLElement): void => {
    const range = doc.createRange?.();
    const selection = doc.defaultView?.getSelection?.();
    if (range === undefined || selection === null || selection === undefined) return;
    range.selectNodeContents(node);
    selection.removeAllRanges();
    selection.addRange(range);
  };

  const commandBlock = (command: string): HTMLElement => {
    const holder = el(doc, "div", undefined, "command-block");
    const code = el(doc, "code", command, "command-text");
    code.setAttribute("tabindex", "0");
    const status = el(doc, "span", "", "copy-status");
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    const copy = async (): Promise<void> => {
      try {
        if (env.clipboard === undefined) throw new Error("Clipboard unavailable");
        await env.clipboard.writeText(command);
        status.textContent = "Copied";
      } catch {
        selectText(code);
        code.focus();
        status.textContent = "Press Ctrl+C to copy";
      }
    };
    const copyButton = button(doc, { label: "Copy", tone: "quiet", onClick: () => void copy() });
    copyButton.setAttribute("aria-label", `Copy the install command: ${command}`);
    const pre = el(doc, "pre", undefined, "command-pre");
    pre.append(code);
    holder.append(pre, copyButton, status);
    return holder;
  };

  const jumpToComparison = (): void => {
    const target = doc.getElementById(COMPARISON_ID);
    target?.scrollIntoView?.({ block: "start" });
    target?.focus();
  };

  const revivedSection = (m: RunModel, report: EquivalenceReport): HTMLElement[] => {
    if (m.deliverable === undefined) return [];
    const view = revivedView(report, m.deliverable);
    const opts = { title: "Revived package", headingLevel: 3 as const, className: "revived" };
    if (view.kind === "none") return [panel(doc, opts, el(doc, "p", view.message, "revived-none"))];
    const status = el(doc, "p", undefined, "revived-status");
    status.append(badge(doc, view.label, view.tone));
    const nodes: Node[] = [status];
    if (view.note !== null) nodes.push(el(doc, "p", view.note, "revived-note"));
    if (view.failures.length > 0) {
      const list = el(doc, "ul", undefined, "revived-failures");
      list.append(...view.failures.map((line) => el(doc, "li", line)));
      nodes.push(list, button(doc, { label: "Go to Original vs Patched", tone: "quiet", onClick: jumpToComparison }));
    }
    nodes.push(el(doc, "p", view.description, "revived-description"));
    if (view.downloads.length > 0) {
      const row = el(doc, "p", undefined, "revived-downloads");
      row.append(...view.downloads.map((d) => downloadButton(d.label, d.href, d.file, d.file.endsWith(".tgz") && view.tone === "pass" ? "primary" : "quiet")));
      nodes.push(row);
    }
    if (view.installCommand !== null) nodes.push(el(doc, "p", "Install it in your project:", "revived-install-label"), commandBlock(view.installCommand));
    if (view.missing !== null) nodes.push(el(doc, "p", view.missing, "revived-missing"));
    return [panel(doc, opts, ...nodes)];
  };

  const reportDetails = (m: RunModel, report: EquivalenceReport): Node[] => {
    const jobId = m.jobId;
    const view = reportView(report, jobId);
    const table = dataTable(doc, {
      caption: "Property comparison",
      columns: ["Property", "Cases", "Mismatches", "Timeouts", "CJS", "ESM"],
      rows: view.rows.map((row) =>
        [row.property, String(row.cases), String(row.mismatches), String(row.timeouts), RESULT_LABEL[row.cjs], RESULT_LABEL[row.esm]],
      ),
    });
    const excluded = el(doc, "ul");
    excluded.append(...view.excluded.map((e) => el(doc, "li", `${e.functionName}: ${plainTerms(e.reason)}`)));
    const stopped = report.stoppedAt ? [stopNoticeBlock(report, view)] : [];
    const allDetails = view.details.length === 0 ? [] : [el(doc, "h4", "All mismatch details by function", "details-heading"), ...view.details.map(propertyDetailBlock)];
    return [
      ...stopped,
      panel(doc, { title: "Properties", headingLevel: 3 }, table),
      ...allDetails,
      panel(
        doc,
        { title: "Excluded functions", headingLevel: 3 },
        view.excluded.length === 0 ? el(doc, "p", "None.", "muted") : excluded,
      ),
      ...revivedSection(m, report),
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
      ...(m.report === null ? [noData(m)] : []),
      ...plateNodes("prove"),
    ),
    region("Details", "details", ...(m.report === null ? stepDetails(m) : reportDetails(m, m.report))),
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
    events: [],
    startedAt: "",
    ended: true,
    tickers: [],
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
        button(doc, { label: "Back to the ledger", href: "#/resurrect", tone: "quiet" }),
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
    const model = newModel(jobId, result.snapshot.package, progressFromSnapshot(result.snapshot), true);
    model.dropped = result.snapshot.logsDropped;
    model.startedAt = result.snapshot.startedAt;
    model.ended = result.snapshot.status !== "running";
    if (model.ended) model.deliverable = result.snapshot.deliverable;
    const ownsHeader = (): boolean => streamJobId === jobId;
    if (result.snapshot.status === "running") {
      streamJobId = jobId;
      labCheck += 1;
      showActive(model.progress, model.packageSpec);
    } else {
      void checkLab();
    }
    const rerender = (): void => replaceContent(views.progress, progressTitle(jobId), liveRun(model), ...runRegions(model));
    rerender();
    const source = new env.EventSource(`/api/jobs/${encodeURIComponent(jobId)}/events`);
    let finished = false;
    let clock: ReturnType<typeof setInterval> | undefined;
    const stopClock = (): void => {
      if (clock !== undefined) clearInterval(clock);
      clock = undefined;
    };
    const tick = (): void => {
      if (!isCurrent() || model.ended) return stopClock();
      for (const update of model.tickers) update();
    };
    if (!model.ended) clock = setInterval(tick, CLOCK_TICK_MS);
    const finish = (): void => {
      finished = true;
      source.close();
      stopClock();
    };
    const apply = (message: Event): void => {
      const data = (message as MessageEvent<string>).data;
      if (typeof data !== "string") return;
      const event = JSON.parse(data) as JobEvent;
      model.progress = progressReducer(model.progress, event);
      model.events.push(event);
      model.ended ||= jobEnded([event]);
      if (event.type === "log") {
        model.logEvents.push(event);
        model.logNode = buildLog(model);
      }
      const ended = event.type !== "log" && event.type !== "step";
      if (ownsHeader()) {
        if (ended) {
          streamJobId = null;
          showIdle();
        } else {
          showActive(model.progress, model.packageSpec);
        }
      }
      rerender();
      if (!ended) return;
      finish();
      void refreshDropped();
      if (event.type === "done") void loadRunData(model, rerender, isCurrent).catch(() => undefined);
    };
    const refreshDropped = async (): Promise<void> => {
      try {
        const latest = await fetchSnapshot(jobId);
        if (latest.kind !== "ok" || !isCurrent()) return;
        const droppedChanged = latest.snapshot.logsDropped !== model.dropped;
        const deliverableChanged = latest.snapshot.deliverable !== undefined && model.deliverable === undefined;
        if (!droppedChanged && !deliverableChanged) return;
        model.dropped = latest.snapshot.logsDropped;
        model.deliverable = latest.snapshot.deliverable;
        if (droppedChanged) model.logNode = buildLog(model);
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
          button(doc, { label: "View progress", href: availability.progressHref, tone: "quiet" }),
        ),
      );
    }
    if (availability.kind === "failed") return failedLoad(views.report, availability.message);
    model.dropped = result.snapshot.logsDropped;
    model.deliverable = result.snapshot.deliverable;
    const rerender = (): void => {
      const report = model.report;
      if (report === null) return;
      const view = reportView(report, jobId);
      replaceContent(
        views.report,
        el(doc, "h2", `Report for ${report.package.name}@${report.package.version}`),
        bannerBlock(report),
        verdictBadge(view),
        el(doc, "p", view.coverage, "coverage"),
        comparisonRegion(report),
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
    replaceContent(section, panel(doc, { title }, emptyBlock("No job selected. Resurrect a package or scan a manifest to start one.")));

  const render = (): void => {
    closeStream?.();
    closeStream = undefined;
    stopViewClock?.();
    generation += 1;
    streamJobId = null;
    const route = parseRoute(env.getHash());
    showView(route.view);
    if (route.view === "progress" && route.jobId !== null) {
      void openProgress(route.jobId);
      return;
    }
    void checkLab();
    if (route.view === "landing") return renderLanding();
    if (route.view === "resurrect") return renderResurrect();
    if (route.view === "scan") return renderScan();
    if (route.view === "progress") return noJob(views.progress, "Progress");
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
    const { view } = parseRoute(env.getHash());
    if (view === "progress" || view === "report") render();
  });
  void pollHealth();
  setInterval(() => {
    void pollHealth();
    void checkLab();
  }, HEALTH_POLL_MS);
}

if (typeof document !== "undefined" && typeof window !== "undefined") {
  startApp({
    document,
    fetch: window.fetch.bind(window),
    EventSource: window.EventSource,
    ...(window.crypto?.subtle === undefined ? {} : { subtle: window.crypto.subtle }),
    ...(navigator.clipboard === undefined ? {} : { clipboard: navigator.clipboard }),
    getHash: () => window.location.hash,
    setHash: (hash) => {
      window.location.hash = hash;
    },
    onHashChange: (listener) => window.addEventListener("hashchange", listener),
  });
}

