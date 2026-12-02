/// <reference lib="dom" />
/** Dashboard entry point: hash routing, the landing page, the Resurrect and Scan screens, Progress_View, Report_View and the server health banner. */
import type { JobEvent, LogLevel } from "../pipeline/events.js";
import type { EquivalenceReport, StepName } from "../report/report.js";
import type { ScanResult } from "../scanner/scanner.js";
import type { DeliverableView, JobSnapshot, JobSummary } from "../server/api-types.js";
import { revivedView } from "./revived-view.js";
import {
  badge,
  button,
  clockTime,
  dataTable,
  frame,
  gauge,
  logView,
  panel,
  stateChip,
  svgEl,
  termLabel,
  withTerms,
  type BadgeTone,
  type TableCell,
} from "./components.js";
import { analyzeInstrument } from "./svg/analyze.js";
import { apparatusInstrument, apparatusText } from "./svg/apparatus.js";
import { jarGlyph } from "./svg/jar.js";
import { gravestone, type GraveState } from "./svg/ornaments.js";
import { patchInstrument } from "./svg/patch.js";
import {
  CERT_TITLE,
  certificateCorner,
  certificateRule,
  certificateSeal,
  certificateView,
  HASH_LABEL,
  HASH_NOT_SIGNATURE,
  type CertField,
  type HashState,
} from "./svg/prove.js";
import { emptyTable, failedExperiment, settledExperiment, warmingMachine } from "./svg/states.js";
import { testInstrument } from "./svg/test.js";
import {
  anatomyFrom,
  apparatusCause,
  apparatusState,
  BUILD_HELP,
  comparisonCounts,
  diffLines,
  mismatchGroups,
  passingCollapsed,
  propertyRowGroup,
  sortedPropertyRows,
  plainTerms,
  RESULT_LABEL,
  STAGE_STATE_LABEL,
  STATUS_LABEL,
  verdictBanner,
  busyMessage,
  controlsDisabled,
  describeApiError,
  describeStop,
  failedStep,
  INTERNAL_ERROR_SENTENCE,
  internalErrorDetail,
  runSubject,
  runTitle,
  elapsedMs,
  formatDuration,
  jobEnded,
  latestLogLine,
  requestReducer,
  runFailure,
  STAGE_ACTIVITY,
  stageCardFor,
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
  isNoPatchStep,
  needsNoPatch,
  NO_PATCH_LABEL,
  NO_PATCH_RESULT_NOTE,
  noPatchSentence,
  NO_VERDICT_TEXT,
  relativeTime,
  shelfGauges,
  parsePlates,
  patchChips,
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
  type GaugeCounts,
  type HistoryItemView,
  type JobRequest,
  type MismatchGroupView,
  type Plate,
  type PlateSlot,
  type PropertyRowGroup,
  type VerdictBanner,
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
  diff?: DiffState;
}

/** Kept on the model so a re-render keeps the diff open and does not fetch it again. */
interface DiffState {
  open: boolean;
  text: string | null;
}

type Page = "progress" | "report";

const comparisonId = (page: Page): string => `${page}-original-vs-patched`;
const DIFF_SUMMARY = "What the patch changed";
const DIFF_LINK = "See what the patch changed";

type SnapshotResult = { kind: "ok"; snapshot: JobSnapshot } | { kind: "unknown" } | { kind: "error"; message: string };

const LOG_LEVELS: LogLevel[] = ["info", "warn", "error"];

const GRAVE_STATE: Record<ProgressState["steps"][StepName]["status"], GraveState> = {
  pending: "dormant",
  running: "running",
  succeeded: "succeeded",
  failed: "failed",
};

function graveFor(step: StepName, state: ProgressState["steps"][StepName]): GraveState {
  return isNoPatchStep(step, state) ? "settled" : GRAVE_STATE[state.status];
}

function progressFromReport(report: EquivalenceReport): ProgressState {
  const stopped = report.stoppedAt ?? null;
  const stopIndex = stopped === null ? STEP_ORDER.length : STEP_ORDER.indexOf(stopped.step);
  const progress = initialProgress();
  STEP_ORDER.forEach((step, index) => {
    if (index < stopIndex) progress.steps[step] = { status: "succeeded" };
    else if (index === stopIndex && stopped !== null) progress.steps[step] = failedStep(stopped);
  });
  return { ...progress, verdict: report.verdict };
}

export const HEALTH_POLL_MS = 5000;
export const CLOCK_TICK_MS = 1000;
export const LEDGER_TICK_MS = 60_000;
export const LEDGER_COLUMNS = ["Package", "Status", "Verdict", "When", "View"] as const;
const RESURRECT_LABEL = "Resurrect";
export const EXAMPLE_PACKAGES = ["mkdirp", "left-pad", "is-odd"] as const;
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
  "verdict-no-patch": "plain",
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

  const exampleChips = (input: HTMLInputElement, error: HTMLElement): HTMLElement => {
    const row = el(doc, "p", undefined, "example-chips");
    const label = el(doc, "span", "Try:", "example-label");
    figureCount += 1;
    label.id = `example-label-${figureCount}`;
    row.setAttribute("role", "group");
    row.setAttribute("aria-labelledby", label.id);
    const fill = (name: string): void => {
      input.value = name;
      error.textContent = "";
      input.setAttribute("aria-invalid", "false");
      input.focus();
    };
    const chip = (name: string): HTMLElement => {
      const node = button(doc, { label: name, tone: "quiet", onClick: () => fill(name) });
      node.classList.add("chip");
      return node;
    };
    row.append(label, ...EXAMPLE_PACKAGES.map(chip));
    return row;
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
    spec.row.append(exampleChips(spec.input, spec.error));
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
      dials.append(gauge(doc, { label: g.label, value: g.value, max: g.max, counts: g.counts, valueText: g.valueText }));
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
    const settled = isNoPatchStep(name, state);
    const item = el(doc, "li", undefined, `step ${settled ? "settled" : state.status}`);
    const status = el(doc, "p");
    status.append(settled ? badge(doc, NO_PATCH_LABEL, "plain") : badge(doc, STATUS_LABEL[state.status], STEP_TONE[state.status]));
    item.append(svgEl(doc, gravestone(name, graveFor(name, state))), el(doc, "strong", STEP_LABEL[name]), status);
    if (settled) {
      item.append(el(doc, "p", noPatchSentence(name, state), "step-note stop-notice stop-settled"));
    } else if (state.status === "failed" && state.reason !== undefined) {
      const notice = describeStop({ ...state, step: name, reason: state.reason }, packageSpec);
      item.append(el(doc, "p", notice.message, `step-reason stop-notice stop-${notice.kind}`));
    }
    return item;
  };

  const downloadButton = (label: string, href: string, filename: string, tone: "primary" | "quiet" | "strong" = "quiet"): HTMLElement => {
    const anchor = button(doc, { label, href, tone }) as HTMLAnchorElement;
    anchor.href = href;
    anchor.download = filename;
    return anchor;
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

  const proportionGauge = (label: string, value: number, max: number, noun: string, counts: GaugeCounts, settled = false): HTMLElement =>
    gauge(doc, { label, value, max, counts, valueText: `${value} of ${max} ${noun}`, settled });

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
      proportionGauge("Properties passed", passed, c.functions, c.functions === 1 ? "property" : "properties", "good"),
      proportionGauge("Mismatches", c.mismatches, c.comparisons, comparisons, "bad"),
      proportionGauge("Timeout cases", c.timeouts, c.comparisons, comparisons, "bad"),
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
    const state = stageCardFor(step, m.progress.steps[step]);
    const card = el(doc, "li", undefined, "stage-card");
    card.setAttribute("data-state", state);
    if (state === "active") card.setAttribute("aria-current", "step");
    const head = el(doc, "div", undefined, "stage-head");
    const names = el(doc, "p", undefined, "stage-names");
    names.append(el(doc, "strong", STEP_LABEL[step], "stage-name"), el(doc, "span", STAGE_STATE_LABEL[state], "stage-state"));
    head.append(svgEl(doc, gravestone(step, graveFor(step, m.progress.steps[step]))), names);
    const duration = (): string => {
      const ms = stageDurationMs(m.progress.steps[step].status, timing, Date.now());
      return ms === null ? "" : formatDuration(ms);
    };
    if (duration() !== "") names.append(ticking(m, el(doc, "span", undefined, "stage-time"), duration));
    card.append(head, ...stageResult(m, step));
    return card;
  };

  const failureBlock = (m: RunModel): HTMLElement[] => {
    const failure = runFailure(m.progress, m.packageSpec);
    if (failure === null) return [];
    const neutral = failure.tone === "neutral";
    const block = el(doc, "div", undefined, neutral ? `run-stop run-no-patch stop-${failure.kind}` : `run-failure failure-${failure.kind}`);
    block.setAttribute("role", neutral ? "status" : "alert");
    const links = el(doc, "p", undefined, "run-failure-links");
    if (m.report !== null || m.progress.verdict !== undefined) {
      links.append(button(doc, { label: "View report", href: `#/report/${encodeURIComponent(m.jobId)}`, tone: "quiet" }));
    }
    links.append(button(doc, { label: "Start a new resurrection", href: "#/resurrect" }));
    figureCount += 1;
    const drawFigure = neutral ? settledExperiment : failedExperiment;
    const figure = svgEl(doc, drawFigure({ id: `run-failure-figure-${figureCount}`, message: failure.text }));
    const body = el(doc, "div", undefined, "run-failure-body");
    body.append(el(doc, "p", failure.text, "run-failure-text"));
    if (failure.detail !== null) body.append(technicalDetails(failure.detail));
    body.append(links);
    block.append(figure, body);
    return [block];
  };

  const jobMeta = (jobId: string): HTMLElement => {
    const meta = el(doc, "p", undefined, "job-meta");
    const id = el(doc, "code", jobId, "job-id");
    id.setAttribute("title", jobId);
    id.setAttribute("tabindex", "0");
    meta.append(el(doc, "span", "Job ", "job-meta-label"), id, " ", ...copyControl(jobId, id, `Copy the job ID: ${jobId}`));
    return meta;
  };

  const liveRun = (m: RunModel): HTMLElement => {
    m.tickers = [];
    const timings = stageTimings(m.events);
    const stages = el(doc, "ol", undefined, "stage-cards");
    stages.setAttribute("aria-label", "Stages");
    stages.append(...STEP_ORDER.map((step) => stageCard(m, step, timings[step])));
    const title = runTitle(runSubject(m.packageSpec, m.logEvents, m.report), m.ended);
    return panel(doc, { title, className: "live-run" }, jobMeta(m.jobId), elapsedClock(m), stages, ...failureBlock(m));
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
        "good",
        needsNoPatch(m.report.stoppedAt),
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

  const countOf = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

  const buildLabel = (name: string): HTMLElement => termLabel(doc, name, BUILD_HELP);

  const termParagraph = (text: string, className: string, seen?: Set<string>): HTMLElement => {
    const node = el(doc, "p", undefined, className);
    node.append(...withTerms(doc, text, BUILD_HELP, seen));
    return node;
  };

  const mismatchGroupBlock = (group: MismatchGroupView): HTMLElement => {
    const detail = group.detail;
    const block = el(doc, "details", undefined, "property-detail");
    if (group.open) block.setAttribute("open", "");
    block.append(
      el(
        doc,
        "summary",
        `${detail.functionName}: ${countOf(detail.mismatchCount, "mismatch", "mismatches")}, ${countOf(detail.timeoutCount, "timeout", "timeouts")}`,
      ),
    );
    if (detail.mismatchCount > 0) {
      block.append(
        el(doc, "p", group.caption, "mismatch-count"),
        dataTable(doc, {
          caption: `Mismatches for ${detail.functionName}`,
          hideCaption: true,
          columns: ["Input", "Original output", "Patched output", "Build"],
          rows: detail.mismatches.map((m) => [m.input, m.originalResult, m.patchedResult, buildLabel(m.entryPoint)]),
          className: "value-table mismatch-table",
          regionLabel: `Mismatches for ${detail.functionName}, scrolls sideways`,
        }),
      );
    }
    if (detail.timeoutCount > 0) {
      const list = el(doc, "ul", undefined, "timeout-list");
      for (const t of detail.timeouts) {
        const item = el(doc, "li");
        item.append(buildLabel(t.entryPoint), `, case ${t.caseIndex}: the ${t.side.toLowerCase()} timed out (${TIMEOUT_REASON[t.reason]})`);
        list.append(item);
      }
      block.append(el(doc, "p", `Timeout cases: ${detail.timeoutCount}`), list, ...notShown(detail.timeoutsNotShown, "timeout cases"));
    }
    return block;
  };

  const comparisonRegion = (report: EquivalenceReport, page: Page): HTMLElement => {
    const groups = mismatchGroups(report);
    let body: Node[];
    if (report.stoppedAt || report.functionsCompared === 0) {
      body = [emptyBlock("Nothing was compared.")];
    } else if (groups.length === 0) {
      body = [emptyBlock("No mismatches: the original and patched versions returned the same results for every compared input.")];
    } else {
      body = groups.map(mismatchGroupBlock);
    }
    const section = region("Original vs Patched", "comparison", ...body);
    section.id = comparisonId(page);
    section.setAttribute("tabindex", "-1");
    return section;
  };

  const bannerBlock = (banner: VerdictBanner): HTMLElement => {
    const block = el(doc, "div", undefined, "verdict-banner");
    const noPatch = banner.verdictClass === "verdict-no-patch";
    block.setAttribute("data-verdict", noPatch ? "no-patch" : banner.verdictText.toLowerCase());
    const stamp = el(doc, "p", undefined, "verdict-stamp");
    stamp.append(el(doc, "span", noPatch ? "Result: " : "Verdict: ", "visually-hidden"), el(doc, "span", banner.verdictText, `verdict-word ${banner.verdictClass}`));
    const seen = new Set<string>();
    const lines = el(doc, "div", undefined, "verdict-lines");
    lines.append(...banner.lines.map((line) => termParagraph(line, "verdict-line", seen)));
    lines.append(el(doc, "p", banner.method, "verdict-method"));
    block.append(stamp, lines);
    return block;
  };

  const meaningBlock = (banner: VerdictBanner): HTMLElement => {
    const section = el(doc, "section", undefined, "meaning");
    const heading = el(doc, "h3", "What this means");
    figureCount += 1;
    heading.id = `meaning-title-${figureCount}`;
    section.setAttribute("aria-labelledby", heading.id);
    const seen = new Set<string>();
    section.append(
      heading,
      ...banner.meaning.map((line) =>
        line === BUILD_HELP ? el(doc, "p", line, "meaning-line build-help") : termParagraph(line, "meaning-line", seen),
      ),
    );
    return section;
  };

  const reportLinks = (): HTMLElement => {
    const links = el(doc, "p", undefined, "report-links");
    links.append(
      button(doc, { label: "Back to the ledger", href: "#/resurrect", tone: "quiet" }),
      button(doc, { label: "Start a new resurrection", href: "#/resurrect" }),
    );
    return links;
  };

  const stopNoticeBlock = (report: EquivalenceReport, view: ReportView, page: Page): HTMLElement => {
    const stop = report.stoppedAt as NonNullable<EquivalenceReport["stoppedAt"]>;
    const notice = describeStop(stop, report.package.name);
    const noPatch = view.verdictClass === "verdict-no-patch";
    const extra = noPatch
      ? [el(doc, "p", `Result: ${view.verdictText}`, "stop-verdict stop-verdict-no-patch"), el(doc, "p", NO_PATCH_RESULT_NOTE, "stop-verdict-note")]
      : [el(doc, "p", `Verdict: ${view.verdictText}`, "stop-verdict")];
    if (page === "progress") extra.push(el(doc, "p", view.disclaimer, "disclaimer"));
    if (!noPatch) return failureState(notice.message, notice.detail, `stop-notice stop-${notice.kind}`, ...extra);
    const block = stateBlock("status", (id, text) => svgEl(doc, settledExperiment({ id, message: text })), notice.message);
    block.classList.add("stop-notice", `stop-${notice.kind}`, "stop-settled");
    block.append(...extra);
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

  /** A Copy button and its polite status. Without a clipboard the target text is selected for Ctrl+C. */
  const copyControl = (text: string, target: HTMLElement, ariaLabel: string): [HTMLElement, HTMLElement] => {
    const status = el(doc, "span", "", "copy-status");
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    const copy = async (): Promise<void> => {
      try {
        if (env.clipboard === undefined) throw new Error("Clipboard unavailable");
        await env.clipboard.writeText(text);
        status.textContent = "Copied";
      } catch {
        selectText(target);
        target.focus();
        status.textContent = "Press Ctrl+C to copy";
      }
    };
    const copyButton = button(doc, { label: "Copy", tone: "quiet", onClick: () => void copy() });
    copyButton.setAttribute("aria-label", ariaLabel);
    return [copyButton, status];
  };

  const commandBlock = (command: string): HTMLElement => {
    const holder = el(doc, "div", undefined, "command-block");
    const code = el(doc, "code", command, "command-text");
    code.setAttribute("tabindex", "0");
    const pre = el(doc, "pre", undefined, "command-pre");
    pre.append(code);
    holder.append(pre, ...copyControl(command, code, `Copy the install command: ${command}`));
    return holder;
  };

  const technicalDetails = (detail: string): HTMLElement => {
    const details = el(doc, "details", undefined, "tech-details");
    const text = el(doc, "pre", detail, "tech-pre");
    text.setAttribute("tabindex", "0");
    text.setAttribute("role", "region");
    text.setAttribute("aria-label", "Technical details, scrolls");
    const actions = el(doc, "p", undefined, "tech-actions");
    actions.append(...copyControl(detail, text, "Copy the technical details"));
    details.append(el(doc, "summary", "Technical details"), text, actions);
    return details;
  };

  /** The cracked-experiment state with a plain sentence; raw error text stays in collapsed technical details. */
  const failureState = (message: string, detail: string | null, className: string, ...extra: Node[]): HTMLElement => {
    const block = errorBlock(message);
    block.classList.add(...className.split(" "));
    block.append(...extra);
    if (detail !== null) block.append(technicalDetails(detail));
    return block;
  };

  const jumpToComparison = (page: Page) => (): void => {
    const target = doc.getElementById(comparisonId(page));
    target?.scrollIntoView?.({ block: "start" });
    target?.focus();
  };

  const renderDiff = (body: HTMLElement, text: string, href: string, file: string): void => {
    const { lines, total } = diffLines(text);
    if (total === 0) {
      body.replaceChildren(el(doc, "p", "The diff is empty.", "muted"));
      return;
    }
    const pre = el(doc, "pre", undefined, "diff-lines");
    pre.append(...lines.map((line) => el(doc, "span", line.text === "" ? " " : line.text, `diff-line diff-${line.kind}`)));
    const scroller = el(doc, "div", undefined, "diff-frame");
    scroller.setAttribute("role", "region");
    scroller.setAttribute("aria-label", "Patch diff, scrolls sideways");
    scroller.setAttribute("tabindex", "0");
    scroller.append(pre);
    const nodes: Node[] = [scroller];
    if (total > lines.length) {
      const more = el(doc, "p", `Showing ${lines.length} of ${total} lines.`, "diff-more");
      more.append(" ", downloadButton("Download the full diff", href, file));
      nodes.push(more);
    }
    body.replaceChildren(...nodes);
  };

  const diffView = (state: DiffState, href: string, file: string, id: string): { details: HTMLElement; open: () => void } => {
    const details = el(doc, "details", undefined, "patch-diff");
    details.id = id;
    const summary = el(doc, "summary", DIFF_SUMMARY);
    const body = el(doc, "div", undefined, "diff-body");
    details.append(summary, body);
    let started = false;
    const load = async (): Promise<void> => {
      if (started) return;
      started = true;
      if (state.text !== null) return renderDiff(body, state.text, href, file);
      body.replaceChildren(busyBlock("Loading the diff..."));
      try {
        const res = await request(href);
        if (!res.ok) throw new Error(await apiError(res, "load"));
        state.text = await res.text();
        renderDiff(body, state.text, href, file);
      } catch (e) {
        started = false;
        body.replaceChildren(errorBlock(`The diff could not be loaded. ${errorMessage(e)}`));
      }
    };
    details.addEventListener("toggle", () => {
      state.open = (details as HTMLDetailsElement).open;
      if (state.open) void load();
    });
    const open = (): void => {
      (details as HTMLDetailsElement).open = true;
      state.open = true;
      void load();
      summary.focus();
    };
    if (state.open) {
      details.setAttribute("open", "");
      void load();
    }
    return { details, open };
  };

  const descriptionWithLink = (text: string, open: (() => void) | null, id: string): HTMLElement => {
    const description = el(doc, "p", text, "revived-description");
    if (open === null) return description;
    const link = el(doc, "a", DIFF_LINK, "diff-link");
    link.setAttribute("href", `#${id}`);
    link.addEventListener("click", (event) => {
      (event as Event).preventDefault?.();
      open();
    });
    description.append(" ", link);
    return description;
  };

  const tarballButton = (d: { label: string; href: string; file: string }, tone: string, label: string): HTMLElement => {
    if (tone === "pass") return downloadButton(d.label, d.href, d.file, "primary");
    const anchor = downloadButton("", d.href, d.file, "strong");
    anchor.textContent = "";
    anchor.append(el(doc, "span", d.label, "btn-main"), el(doc, "span", label, "btn-sub"));
    anchor.setAttribute("aria-label", `${d.label}, ${label}`);
    return anchor;
  };

  const revivedSection = (m: RunModel, report: EquivalenceReport, page: Page): HTMLElement[] => {
    if (m.deliverable === undefined) return [];
    const view = revivedView(report, m.deliverable);
    const opts = { title: "Revived package", headingLevel: 3 as const, className: "revived" };
    if (view.kind === "none") return [panel(doc, opts, el(doc, "p", view.message, "revived-none"))];
    const status = el(doc, "p", undefined, "revived-status");
    status.append(badge(doc, view.label, view.tone));
    const nodes: Node[] = [status];
    if (view.note !== null) nodes.push(el(doc, "p", view.note, "revived-note"));
    const deliverable = m.deliverable;
    const diffId = `${page}-patch-changes`;
    const diff =
      deliverable !== null && deliverable.diff !== null && deliverable.downloads.diff !== null
        ? diffView((m.diff ??= { open: false, text: null }), deliverable.downloads.diff, deliverable.diff.file, diffId)
        : null;
    nodes.push(descriptionWithLink(view.description, diff?.open ?? null, diffId));
    if (view.downloads.length > 0) {
      const row = el(doc, "p", undefined, "revived-downloads");
      row.append(
        ...view.downloads.map((d) => {
          const anchor = d.file.endsWith(".tgz") ? tarballButton(d, view.tone, view.label) : downloadButton(d.label, d.href, d.file);
          anchor.classList.add("btn-large");
          return anchor;
        }),
      );
      nodes.push(row);
    }
    if (view.failures.length > 0) {
      nodes.push(button(doc, { label: "Go to Original vs Patched", tone: "quiet", onClick: jumpToComparison(page) }));
    }
    if (view.installCommand !== null) nodes.push(el(doc, "p", "Install it in your project:", "revived-install-label"), commandBlock(view.installCommand));
    if (view.missing !== null) nodes.push(el(doc, "p", view.missing, "revived-missing"));
    if (diff !== null) nodes.push(diff.details);
    return [panel(doc, opts, ...nodes)];
  };

  const propertyCell = (name: string, group: PropertyRowGroup): HTMLElement => {
    const holder = el(doc, "span", undefined, "property-cell");
    if (group !== "pass") holder.append(badge(doc, "Fail", "fail"), " ");
    holder.append(el(doc, "span", name, "property-name"));
    return holder;
  };

  const propertiesPanel = (view: ReportView, page: Page): HTMLElement => {
    const rows = sortedPropertyRows(view.rows);
    if (rows.length === 0) {
      return panel(doc, { title: "Properties", headingLevel: 3, className: "properties" }, el(doc, "p", "No properties were run.", "muted"));
    }
    const groups = rows.map(propertyRowGroup);
    const passing = groups.filter((g) => g === "pass").length;
    const collapsed = passingCollapsed(rows.length - passing, passing);
    let rowNodes: HTMLElement[] = [];
    const table = dataTable(doc, {
      caption: "Property comparison",
      columns: ["Property", "Cases", "Mismatches", "Timeouts", buildLabel("CJS"), buildLabel("ESM")],
      rows: rows.map((row, i) => [
        propertyCell(row.property, groups[i]!),
        String(row.cases),
        String(row.mismatches),
        String(row.timeouts),
        RESULT_LABEL[row.cjs],
        RESULT_LABEL[row.esm],
      ]),
      className: "properties-table",
      regionLabel: "Property comparison, scrolls sideways",
      onRows: (nodes) => {
        rowNodes = nodes;
      },
    });
    table.id = `${page}-properties-table`;
    const passRows = rowNodes.filter((_, i) => groups[i] === "pass");
    rowNodes.forEach((row, i) => {
      row.className = `property-row property-${groups[i]}`;
    });
    const nodes: Node[] = [table];
    if (collapsed) {
      const label = (expanded: boolean): string =>
        `${expanded ? "Hide" : "Show"} ${passing} passing ${passing === 1 ? "property" : "properties"}`;
      let expanded = false;
      const toggle: HTMLElement = button(doc, {
        label: label(false),
        tone: "quiet",
        onClick: () => {
          expanded = !expanded;
          for (const row of passRows) row.hidden = !expanded;
          toggle.textContent = label(expanded);
          toggle.setAttribute("aria-expanded", String(expanded));
        },
      });
      toggle.classList.add("passing-toggle");
      toggle.setAttribute("aria-expanded", "false");
      toggle.setAttribute("aria-controls", table.id);
      for (const row of passRows) row.hidden = true;
      nodes.push(toggle);
    }
    return panel(doc, { title: "Properties", headingLevel: 3, className: "properties" }, ...nodes);
  };

  const evidencePanel = (report: EquivalenceReport, view: ReportView, page: Page): HTMLElement => {
    const downloads = el(doc, "p", undefined, "evidence-downloads");
    downloads.append(
      downloadButton("Download JSON", view.downloads.json, "equivalence-report.json"),
      downloadButton("Download Markdown", view.downloads.markdown, "equivalence-report.md"),
    );
    return panel(
      doc,
      { title: "Evidence", headingLevel: 3, className: "evidence" },
      el(doc, "p", `Seed: ${report.seed}`),
      ...(page === "progress" ? [el(doc, "p", view.disclaimer, "disclaimer")] : []),
      downloads,
    );
  };

  const reportDetails = (m: RunModel, report: EquivalenceReport, page: Page): Node[] => {
    const view = reportView(report, m.jobId);
    const excluded = el(doc, "ul");
    excluded.append(...view.excluded.map((e) => el(doc, "li", `${e.functionName}: ${plainTerms(e.reason)}`)));
    const stopped = report.stoppedAt ? [stopNoticeBlock(report, view, page)] : [];
    return [
      comparisonRegion(report, page),
      ...stopped,
      propertiesPanel(view, page),
      panel(
        doc,
        { title: "Excluded functions", headingLevel: 3 },
        view.excluded.length === 0 ? el(doc, "p", "None.", "muted") : excluded,
      ),
      ...(page === "progress" ? revivedSection(m, report, page) : []),
      evidencePanel(report, view, page),
      reportLinks(),
    ];
  };

  const stepDetails = (m: RunModel): Node[] => {
    const list = el(doc, "ol", undefined, "steps");
    list.append(...STEP_ORDER.map((step) => stepItem(step, m.progress.steps[step], m.packageSpec)));
    const nodes: Node[] = [list];
    if (m.progress.error !== undefined) {
      nodes.push(failureState(INTERNAL_ERROR_SENTENCE, internalErrorDetail(m.progress.error, m.progress.errorDetail), "internal-error"));
    }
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

  const logRegions = (m: RunModel, page: Page): HTMLElement[] =>
    page === "report" && logLines(m.logEvents).length === 0 ? [] : [logRegion(m)];

  const patchChipList = (m: RunModel): HTMLElement[] => {
    const chips = patchChips(m.deliverable?.summary);
    if (chips.length === 0) return [];
    const list = el(doc, "ul", undefined, "chip-list patch-chips");
    list.setAttribute("aria-label", "Files the patch changed");
    list.append(...chips.map((c) => stateChip(doc, { name: c.name, state: c.state, title: c.path })));
    return [list];
  };

  const certValue = (field: CertField, hash: HashState | null): HTMLElement => {
    const value = el(doc, "dd", undefined, "cert-value");
    if (field.pending) value.classList.add("cert-pending");
    if (field.mono === true) value.classList.add("cert-mono");
    if (field.tone !== undefined) value.classList.add(`cert-tone-${field.tone}`);
    if (field.datetime !== undefined) {
      const time = el(doc, "time", field.value);
      time.setAttribute("datetime", field.datetime);
      time.setAttribute("title", field.datetime);
      value.append(time);
    } else if (field.key === "hash" && hash?.kind === "ready") {
      const code = el(doc, "code", hash.hex, "cert-hash");
      code.setAttribute("tabindex", "0");
      const row = el(doc, "span", undefined, "cert-hash-row");
      row.append(code, ...copyControl(hash.hex, code, "Copy the report hash"));
      value.append(row);
    } else {
      value.textContent = field.value;
    }
    if (field.key === "hash" && hash !== null) value.append(el(doc, "span", HASH_NOT_SIGNATURE, "cert-hash-note"));
    return value;
  };
  const certField = (field: CertField, hash: HashState | null): HTMLElement => {
    const row = el(doc, "div", undefined, `cert-field cert-field-${field.key}`);
    row.setAttribute("data-field", field.key);
    const label = el(doc, "dt", field.label, "cert-label");
    if (field.key === "hash" && hash !== null) {
      label.append(el(doc, "span", HASH_LABEL, "cert-hash-label"));
      row.setAttribute("data-hash-state", hash.kind);
    }
    row.append(label, certValue(field, hash));
    return row;
  };
  const certificate = (m: RunModel, page: Page): HTMLElement => {
    const view = certificateView({
      report: m.report,
      hash: m.hash,
      packageSpec: m.packageSpec,
      proveStatus: m.progress.steps.prove.status,
      runFailed: m.progress.error !== undefined,
      showDisclaimer: page === "progress",
    });
    const cert = el(doc, "article", undefined, `cert ${view.sealed ? "cert-sealed" : "cert-draft"}`);
    cert.setAttribute("data-sealed", String(view.sealed));
    cert.setAttribute("data-verdict", view.verdict ?? "");
    const heading = el(doc, "h4", CERT_TITLE, "cert-title");
    figureCount += 1;
    heading.id = `cert-title-${figureCount}`;
    cert.setAttribute("aria-labelledby", heading.id);
    const ornaments = el(doc, "span", undefined, "cert-frame");
    ornaments.setAttribute("aria-hidden", "true");
    ornaments.append(
      svgEl(doc, certificateRule(false)),
      svgEl(doc, certificateRule(true)),
      ...(["tl", "tr", "bl", "br"] as const).map((corner) => svgEl(doc, certificateCorner(corner))),
    );
    const titleBlock = el(doc, "div", undefined, "cert-title-block");
    titleBlock.append(heading, ...(view.status === null ? [] : [el(doc, "p", view.status, "cert-status")]));
    const head = el(doc, "header", undefined, "cert-head");
    head.append(titleBlock, svgEl(doc, certificateSeal(view.seal)));
    const fields = el(doc, "dl", undefined, "cert-fields");
    fields.append(...view.fields.map((field) => certField(field, view.hash)));
    cert.append(ornaments, head, fields, ...(view.disclaimer === null ? [] : [el(doc, "p", view.disclaimer, "cert-disclaimer")]));
    return cert;
  };
  const runRegions = (m: RunModel, page: Page): Node[] => [
    apparatusRegion(m, apparatusState(m.progress, m.hasJob)),
    analyzeRegion(m),
    testRegion(m),
    region(
      "Patch",
      "instrument patch",
      svgEl(doc, patchInstrument({ id: "run-patch", step: m.progress.steps.patch })),
      ...patchChipList(m),
      ...plateNodes("patch"),
    ),
    region("Prove", "instrument prove", certificate(m, page), ...plateNodes("prove")),
    region("Details", "details", ...(m.report === null ? stepDetails(m) : reportDetails(m, m.report, page))),
    ...logRegions(m, page),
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
    const rerender = (): void => replaceContent(views.progress, liveRun(model), ...runRegions(model, "progress"));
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
    if (availability.kind === "failed") {
      const error = result.snapshot.error;
      if (error === null) return failedLoad(views.report, availability.message);
      const detail = internalErrorDetail(error, result.snapshot.errorDetail);
      return replaceContent(views.report, failureState(INTERNAL_ERROR_SENTENCE, detail, "internal-error"));
    }
    model.dropped = result.snapshot.logsDropped;
    model.deliverable = result.snapshot.deliverable;
    const rerender = (): void => {
      const report = model.report;
      if (report === null) return;
      const banner = verdictBanner(report);
      replaceContent(
        views.report,
        el(doc, "h2", `Report for ${report.package.name}@${report.package.version}`),
        bannerBlock(banner),
        meaningBlock(banner),
        ...revivedSection(model, report, "report"),
        ...runRegions(model, "report"),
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

