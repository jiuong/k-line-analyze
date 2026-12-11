import { createDefaultChartHost, type ChartHost } from "../src/chart/host.js";
import { closedBars } from "../src/page/closedBars.js";
import {
  MONITOR_BAR_COUNT,
  MONITOR_POLL_MS,
  deleteMonitorTrade,
  journalToReports,
  mergeMonitorJournal,
  monitorRows,
  monitorSummary,
  type MonitorJournalFile,
} from "../src/page/monitorJournal.js";
import type { ReviewRunOptions } from "../src/page/reviewModel.js";
import {
  closedScanChanged,
  closedScanKey,
  earliestMarkUnix,
  mergeSessionBars,
  type ClosedScanKey,
} from "../src/page/sessionBars.js";
import { yieldForPaint } from "../src/page/yieldForPaint.js";
import { SCORE_FUNCTIONS, SECOND_ENTRY_JUDGES, type ScoreJudgeId } from "../src/strategy/scoreCatalog.js";
import type { Bar, TimeFrame } from "../src/types/bars.js";
import type { SetupReport } from "../src/utils/setupMeasure.js";
import { isTimeFrame } from "../src/types/bars.js";
import { toTimeString } from "../src/utils/time.js";
import { isTakeProfitName, type TakeProfitName } from "../src/utils/takeProfit.js";

type CatalogOption = { code: string; label: string };

type BarsPayload = {
  data: Bar[];
  error?: string;
  meta?: { degraded?: boolean; mt5_error?: string | null };
  source?: "local" | "mt5";
};

const form = document.querySelector<HTMLFormElement>("#monitor");
const symbolSelect = document.querySelector<HTMLSelectElement>("#symbol");
const timeframeSelect = document.querySelector<HTMLSelectElement>("#timeframe");
const startButton = document.querySelector<HTMLButtonElement>("#start");
const stopButton = document.querySelector<HTMLButtonElement>("#stop");
const checksEl = document.querySelector<HTMLElement>("#monitor-checks");
const judgesEl = document.querySelector<HTMLElement>("#judges");
const statusEl = document.querySelector<HTMLParagraphElement>("#status");
const canvas = document.querySelector<HTMLCanvasElement>("#chart");
const chartHost = document.querySelector<HTMLElement>("#chart-host");
const tradesEl = document.querySelector<HTMLElement>("#setup-trades");

if (
  !form ||
  !symbolSelect ||
  !timeframeSelect ||
  !startButton ||
  !stopButton ||
  !checksEl ||
  !judgesEl ||
  !statusEl ||
  !canvas ||
  !chartHost ||
  !tradesEl
) {
  throw new Error("Monitor page is missing required elements");
}

for (const item of SCORE_FUNCTIONS) {
  const label = document.createElement("label");
  const box = document.createElement("input");
  box.type = "checkbox";
  box.dataset.measure = item.id;
  label.append(box, document.createTextNode(item.label));
  checksEl.append(label);
  if (item.id === "measureSecondEntry" || item.targets.length > 0) {
    box.addEventListener("change", syncParams);
  }
}

const failedTargetEl = document.createElement("div");
failedTargetEl.id = "failed-target";
failedTargetEl.hidden = true;
judgesEl.before(failedTargetEl);
appendTargetSelect(failedTargetEl, "measureFailedBreakout");
appendTargetSelect(judgesEl, "measureSecondEntry");

const countLabel = document.createElement("label");
countLabel.textContent = "次数";
const countSelect = document.createElement("select");
countSelect.dataset.role = "entry-count";
for (const value of [1, 2, 3]) {
  const option = document.createElement("option");
  option.value = String(value);
  option.textContent = String(value);
  countSelect.append(option);
}
countSelect.value = "2";
countLabel.append(countSelect);
judgesEl.append(countLabel);

for (const judge of SECOND_ENTRY_JUDGES) {
  const label = document.createElement("label");
  const box = document.createElement("input");
  box.type = "checkbox";
  box.dataset.judge = judge.id;
  box.checked = true;
  label.append(box, document.createTextNode(judge.label));
  judgesEl.append(label);
}

const hostReady = createDefaultChartHost();
let host: ChartHost | null = null;
let mounted = false;
let running = false;
let fitted = false;
let timer = 0;
let journal: MonitorJournalFile | null = null;
let sessionBars: Bar[] = [];
let scanKey: ClosedScanKey | undefined;
let savedJournal = "";
let lastClosedTime: string | undefined;
let tail: Promise<void> = Promise.resolve();
let session = 0;
let scanWorker: Worker | null = null;
let scanSeq = 0;

form.addEventListener("submit", (event) => {
  event.preventDefault();
  void start();
});

stopButton.addEventListener("click", () => {
  stop();
});

symbolSelect.addEventListener("change", () => {
  if (running) stop();
});

timeframeSelect.addEventListener("change", () => {
  if (running) stop();
});

window.addEventListener("pagehide", () => {
  stop();
  scanWorker?.terminate();
  scanWorker = null;
  if (mounted && host) {
    host.unmount();
    mounted = false;
  }
});

void loadCatalog();

function syncParams(): void {
  judgesEl!.hidden = !measureChecked("measureSecondEntry");
  failedTargetEl.hidden = !measureChecked("measureFailedBreakout");
}

function measureChecked(id: string): boolean {
  return checksEl!.querySelector<HTMLInputElement>(`input[data-measure='${id}']`)?.checked === true;
}

function appendTargetSelect(parent: HTMLElement, functionId: string): void {
  const spec = SCORE_FUNCTIONS.find((item) => item.id === functionId);
  if (!spec || spec.targets.length === 0) return;
  const label = document.createElement("label");
  label.textContent = "止盈";
  const select = document.createElement("select");
  select.dataset.role = "target";
  select.dataset.functionId = functionId;
  for (const target of spec.targets) {
    const option = document.createElement("option");
    option.value = target;
    option.textContent = target;
    select.append(option);
  }
  select.value = "TP1";
  label.append(select);
  parent.append(label);
}

function readTarget(functionId: "measureSecondEntry" | "measureFailedBreakout"): TakeProfitName | undefined {
  const select = document.querySelector<HTMLSelectElement>(
    `select[data-role="target"][data-function-id="${functionId}"]`,
  );
  const value = select?.value ?? "";
  if (!isTakeProfitName(value)) return undefined;
  return value;
}

function selectedMeasures(): string[] {
  return Array.from(checksEl!.querySelectorAll<HTMLInputElement>("input[data-measure]:checked")).map(
    (box) => box.dataset.measure ?? "",
  ).filter((id) => id !== "");
}

function reviewOptions(measureIds: readonly string[]) {
  const targets: {
    measureSecondEntry?: TakeProfitName;
    measureFailedBreakout?: TakeProfitName;
  } = {};
  if (measureIds.includes("measureSecondEntry")) {
    const target = readTarget("measureSecondEntry");
    if (target !== undefined) targets.measureSecondEntry = target;
  }
  if (measureIds.includes("measureFailedBreakout")) {
    const target = readTarget("measureFailedBreakout");
    if (target !== undefined) targets.measureFailedBreakout = target;
  }
  return {
    ...(measureIds.includes("measureSecondEntry")
      ? { entryCount: readEntryCount(), judges: selectedJudges() }
      : {}),
    ...(Object.keys(targets).length > 0 ? { targets } : {}),
  };
}

function readEntryCount(): number {
  const select = judgesEl!.querySelector<HTMLSelectElement>("select[data-role='entry-count']");
  const raw = Number(select?.value ?? "2");
  if (!Number.isInteger(raw) || raw < 1) return 2;
  return raw;
}

function selectedJudges(): ScoreJudgeId[] {
  return Array.from(judgesEl!.querySelectorAll<HTMLInputElement>("input[data-judge]:checked")).flatMap(
    (box) => {
      const id = box.dataset.judge;
      return id && SECOND_ENTRY_JUDGES.some((judge) => judge.id === id)
        ? [id as ScoreJudgeId]
        : [];
    },
  );
}

async function loadCatalog(): Promise<void> {
  try {
    const response = await fetch("/api/catalog");
    const body = (await response.json()) as {
      symbols?: CatalogOption[];
      timeframes?: CatalogOption[];
      error?: string;
    };
    if (!response.ok) {
      statusEl!.textContent = body.error ?? response.statusText;
      return;
    }
    fillSelect(symbolSelect!, body.symbols);
    fillSelect(timeframeSelect!, body.timeframes);
  } catch (err) {
    statusEl!.textContent = err instanceof Error ? err.message : String(err);
  }
}

function fillSelect(
  select: HTMLSelectElement,
  options: CatalogOption[] | undefined,
): void {
  select.replaceChildren();
  if (!Array.isArray(options)) return;
  for (const option of options) {
    const item = document.createElement("option");
    item.value = option.code;
    item.textContent = `${option.label} (${option.code})`;
    select.append(item);
  }
}

function enqueue(task: () => Promise<void>): Promise<void> {
  const run = tail.then(task, task);
  tail = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

async function start(): Promise<void> {
  const symbol = symbolSelect!.value.trim();
  const timeframe = timeframeSelect!.value.trim();
  if (!isTimeFrame(timeframe) || symbol === "") {
    statusEl!.textContent = "请选择品种和周期";
    return;
  }
  stop();
  const sessionId = session;
  running = true;
  fitted = false;
  sessionBars = [];
  scanKey = undefined;
  savedJournal = "";
  startButton!.hidden = true;
  stopButton!.hidden = false;
  statusEl!.textContent = "读取交易记录…";
  try {
    journal = await fetchJournal(symbol, timeframe);
  } catch (err) {
    running = false;
    startButton!.hidden = false;
    stopButton!.hidden = true;
    statusEl!.textContent = err instanceof Error ? err.message : String(err);
    return;
  }
  renderTable();
  await enqueue(() => tick(symbol, timeframe, sessionId));
  if (!running || sessionId !== session) return;
  timer = window.setInterval(() => {
    void enqueue(() => tick(symbol, timeframe, sessionId));
  }, MONITOR_POLL_MS);
}

function stop(): void {
  running = false;
  session += 1;
  window.clearInterval(timer);
  timer = 0;
  startButton!.hidden = false;
  stopButton!.hidden = true;
}

async function tick(symbol: string, timeframe: TimeFrame, sessionId: number): Promise<void> {
  if (!running || sessionId !== session) return;
  try {
    const payload = await fetchBars(symbol, timeframe);
    if (!running || sessionId !== session) return;
    if (!payload) return;
    let incoming = payload.data;
    if (sessionBars.length === 0 && journal && journal.trades.length > 0) {
      const earliest = earliestMarkUnix(journal.trades);
      const first = incoming[0]?.time;
      if (earliest !== undefined && first !== undefined && earliest < first) {
        const older = await fetchBarsFrom(symbol, timeframe, earliest);
        if (older) incoming = mergeSessionBars(older, incoming);
      }
    }
    if (!running || sessionId !== session) return;
    sessionBars = mergeSessionBars(sessionBars, incoming);
    const closed = closedBars(sessionBars, timeframe, Math.floor(Date.now() / 1000));
    const measureIds = selectedMeasures();
    const options = reviewOptions(measureIds);
    const nextKey = closedScanKey(closed, scanOptionsKey(measureIds, options));
    const scan = closedScanChanged(scanKey, nextKey);
    if (!scan || !journal) {
      await paint(sessionBars, closed, false);
      writeStatus(payload, sessionBars.length);
      return;
    }
    statusEl!.textContent = "计算中";
    await yieldForPaint();
    if (!running || sessionId !== session || !journal) return;
    const reports = await scanReports(closed, measureIds, options);
    if (!running || sessionId !== session || !journal) return;
    const windowStart = closed[0] ? toTimeString(closed[0].time) : undefined;
    journal = mergeMonitorJournal(journal, reports, {
      enabledIds: measureIds,
      ...(windowStart !== undefined ? { windowStart } : {}),
    });
    const body = journalKey(journal);
    const changed = body !== savedJournal;
    if (!running || sessionId !== session) return;
    await paint(sessionBars, closed, true);
    if (changed) {
      journal = await saveJournal(journal);
      savedJournal = journalKey(journal);
    }
    scanKey = nextKey;
    writeStatus(payload, sessionBars.length);
  } catch (err) {
    if (!running || sessionId !== session) return;
    statusEl!.textContent = err instanceof Error ? err.message : String(err);
  }
}

function scanOptionsKey(measureIds: readonly string[], options: ReviewRunOptions): string {
  return JSON.stringify({ measureIds, options });
}

function journalKey(book: MonitorJournalFile): string {
  const rows = book.trades.map((row) => [
    row.key,
    row.trade.outcome,
    row.trade.activeStop,
    row.trade.activeTarget,
    row.trade.exit?.time ?? "",
    row.trade.exit?.price ?? "",
    row.trade.remainingSize,
  ]);
  return JSON.stringify({ rows, deleted: book.deleted });
}

function writeStatus(payload: BarsPayload, count: number): void {
  const degraded = payload.meta?.degraded ? " (degraded)" : "";
  const note = payload.meta?.mt5_error ? ` ${payload.meta.mt5_error}` : "";
  statusEl!.textContent = `${payload.source ?? "mt5"}${degraded} · ${count} 根${note}`;
}

function reviewWorker(): Worker {
  if (!scanWorker) {
    scanWorker = new Worker(new URL("./monitorScan.worker.ts", import.meta.url), { type: "module" });
  }
  return scanWorker;
}

function scanReports(
  bars: readonly Bar[],
  measureIds: readonly string[],
  options: ReviewRunOptions,
): Promise<SetupReport[]> {
  if (measureIds.length === 0 || bars.length === 0) return Promise.resolve([]);
  const id = ++scanSeq;
  const worker = reviewWorker();
  return new Promise((resolve, reject) => {
    const onMessage = (event: MessageEvent<{ id: number; reports?: SetupReport[]; error?: string }>) => {
      if (event.data.id !== id) return;
      cleanup();
      if (event.data.error) reject(new Error(event.data.error));
      else resolve(event.data.reports ?? []);
    };
    const onError = () => {
      cleanup();
      reject(new Error("scan failed"));
    };
    const cleanup = () => {
      worker.removeEventListener("message", onMessage);
      worker.removeEventListener("error", onError);
    };
    worker.addEventListener("message", onMessage);
    worker.addEventListener("error", onError);
    worker.postMessage({ id, bars, measureIds, options });
  });
}

async function paint(bars: readonly Bar[], closed: readonly Bar[], scanned: boolean): Promise<void> {
  const chart = await hostReady;
  host = chart;
  if (!mounted) {
    chart.mount(canvas!, { container: chartHost });
    mounted = true;
  }
  const timeframe = timeframeSelect!.value;
  if (!isTimeFrame(timeframe)) return;
  chart.setBars(bars, timeframe, { fit: !fitted });
  fitted = true;
  lastClosedTime = closed.length > 0 ? toTimeString(closed[closed.length - 1]!.time) : undefined;
  if (!scanned) return;
  chart.setReports(journal ? journalToReports(journal, lastClosedTime) : []);
  renderTable();
}

function renderTable(): void {
  tradesEl!.replaceChildren();
  if (!journal) return;
  tradesEl!.append(renderSummary(journal));
  const rows = monitorRows(journal);
  if (rows.open.length === 0 && rows.done.length === 0) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent = "没有交易";
    tradesEl!.append(empty);
    return;
  }
  tradesEl!.append(renderSection("进行中", rows.open), renderSection("已完成", rows.done));
}

function renderSummary(book: MonitorJournalFile): HTMLElement {
  const summary = monitorSummary(book);
  const line = document.createElement("p");
  line.className = "summary";
  line.textContent = [
    `单数 ${summary.count}`,
    `平均胜率 ${formatRate(summary.winRate)}`,
    `平均盈亏比 ${formatRatio(summary.payoffRatio)}`,
    `总盈亏 ${formatPnl(summary.totalPnl)}`,
  ].join(" · ");
  return line;
}

function renderSection(title: string, rows: ReturnType<typeof monitorRows>["open"]): HTMLElement {
  const section = document.createElement("section");
  const heading = document.createElement("h3");
  heading.textContent = title;
  section.append(heading);
  if (rows.length === 0) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent = "无";
    section.append(empty);
    return section;
  }
  const table = document.createElement("table");
  const head = document.createElement("tr");
  for (const label of ["形态", "Basis", "方向", "入场", "止损", "止盈", "离场", "状态", ""]) {
    const th = document.createElement("th");
    th.textContent = label;
    head.append(th);
  }
  const thead = document.createElement("thead");
  thead.append(head);
  const tbody = document.createElement("tbody");
  for (const row of rows) {
    const tr = document.createElement("tr");
    for (const cell of [
      row.measure,
      row.basis,
      row.direction,
      formatPrice(row.entry),
      formatPrice(row.stop),
      formatPrice(row.target),
      row.exit,
      row.status,
    ]) {
      const td = document.createElement("td");
      td.textContent = cell;
      tr.append(td);
    }
    const action = document.createElement("td");
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "删除";
    button.addEventListener("click", () => {
      void enqueue(() => removeTrade(row.key));
    });
    action.append(button);
    tr.append(action);
    tbody.append(tr);
  }
  table.append(thead, tbody);
  section.append(table);
  return section;
}

async function removeTrade(key: string): Promise<void> {
  if (!journal) return;
  const previous = journal;
  journal = deleteMonitorTrade(journal, key);
  renderTable();
  if (host) host.setReports(journalToReports(journal, lastClosedTime));
  try {
    journal = await saveJournal(journal);
    savedJournal = journalKey(journal);
  } catch (err) {
    journal = previous;
    renderTable();
    if (host) host.setReports(journalToReports(journal, lastClosedTime));
    statusEl!.textContent = err instanceof Error ? err.message : String(err);
  }
}

async function fetchBars(symbol: string, timeframe: TimeFrame): Promise<BarsPayload | null> {
  const params = new URLSearchParams({
    symbol,
    timeframe,
    count: String(MONITOR_BAR_COUNT),
    refresh: "1",
  });
  const response = await fetch(`/api/bars?${params.toString()}`);
  const body = (await response.json()) as BarsPayload;
  if (!response.ok || !Array.isArray(body.data)) {
    statusEl!.textContent = body.error ?? response.statusText;
    return null;
  }
  return body;
}

async function fetchBarsFrom(
  symbol: string,
  timeframe: TimeFrame,
  fromUnix: number,
): Promise<Bar[] | null> {
  const params = new URLSearchParams({
    symbol,
    timeframe,
    from: String(fromUnix),
    to: String(Math.floor(Date.now() / 1000)),
  });
  const response = await fetch(`/api/bars?${params.toString()}`);
  const body = (await response.json()) as BarsPayload;
  if (!response.ok || !Array.isArray(body.data)) return null;
  return body.data;
}

async function fetchJournal(symbol: string, timeframe: TimeFrame): Promise<MonitorJournalFile> {
  const params = new URLSearchParams({ symbol, timeframe });
  const response = await fetch(`/api/monitor/journal?${params.toString()}`);
  const body = (await response.json()) as MonitorJournalFile & { error?: string };
  if (!response.ok) {
    throw new Error(body.error ?? response.statusText);
  }
  return body;
}

async function saveJournal(next: MonitorJournalFile): Promise<MonitorJournalFile> {
  const params = new URLSearchParams({ symbol: next.symbol, timeframe: next.timeframe });
  const response = await fetch(`/api/monitor/journal?${params.toString()}`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(next),
  });
  const body = (await response.json()) as MonitorJournalFile & { error?: string };
  if (!response.ok) {
    throw new Error(body.error ?? response.statusText);
  }
  return body;
}

function formatPrice(value: number): string {
  return Number.isFinite(value) ? String(value) : "";
}

function formatRate(value: number | null): string {
  if (value === null) return "—";
  return `${(value * 100).toFixed(1)}%`;
}

function formatRatio(value: number | null): string {
  if (value === null) return "—";
  return value.toFixed(2);
}

function formatPnl(value: number | null): string {
  if (value === null) return "—";
  const rounded = Math.round(value * 100) / 100;
  return rounded > 0 ? `+${rounded}` : String(rounded);
}
