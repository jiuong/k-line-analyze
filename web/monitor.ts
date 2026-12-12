import { createDefaultChartHost, type ChartHost } from "../src/chart/host.js";
import { closedBars } from "../src/page/closedBars.js";
import {
  journalToReports,
  monitorRows,
  monitorSummary,
  type MonitorJournalFile,
} from "../src/page/monitorJournal.js";
import type { ReviewRunOptions } from "../src/page/reviewModel.js";
import { SCORE_FUNCTIONS, SECOND_ENTRY_JUDGES, type ScoreJudgeId } from "../src/strategy/scoreCatalog.js";
import type { Bar, TimeFrame } from "../src/types/bars.js";
import { isTimeFrame } from "../src/types/bars.js";
import { toTimeString } from "../src/utils/time.js";
import { isTakeProfitName, type TakeProfitName } from "../src/utils/takeProfit.js";

type CatalogOption = { code: string; label: string };

type MonitorSnapshot = {
  running: boolean;
  symbol: string;
  timeframe: string;
  measureIds: string[];
  options: ReviewRunOptions;
  bars: Bar[];
  journal: MonitorJournalFile | null;
  status: string;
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
  box.addEventListener("change", () => {
    syncParams();
    void pushOptions();
  });
  label.append(box, document.createTextNode(item.label));
  checksEl.append(label);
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
countSelect.addEventListener("change", () => {
  void pushOptions();
});
countLabel.append(countSelect);
judgesEl.append(countLabel);

for (const judge of SECOND_ENTRY_JUDGES) {
  const label = document.createElement("label");
  const box = document.createElement("input");
  box.type = "checkbox";
  box.dataset.judge = judge.id;
  box.checked = true;
  box.addEventListener("change", () => {
    void pushOptions();
  });
  label.append(box, document.createTextNode(judge.label));
  judgesEl.append(label);
}

const hostReady = createDefaultChartHost();
let host: ChartHost | null = null;
let mounted = false;
let fitted = false;
let paintedKey = "";
let journal: MonitorJournalFile | null = null;
let lastClosedTime: string | undefined;
let applying = false;
let armed = false;
let stream: EventSource | null = null;

form.addEventListener("submit", (event) => {
  event.preventDefault();
  void start();
});

stopButton.addEventListener("click", () => {
  void stop();
});

symbolSelect.addEventListener("change", () => {
  if (applying || stopButton.hidden) return;
  void stop();
});

timeframeSelect.addEventListener("change", () => {
  if (applying || stopButton.hidden) return;
  void stop();
});

window.addEventListener("pagehide", () => {
  stream?.close();
  stream = null;
  if (mounted && host) {
    host.unmount();
    mounted = false;
  }
});

window.addEventListener("pageshow", () => {
  connect();
});

void loadCatalog().finally(() => {
  connect();
});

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
  select.addEventListener("change", () => {
    void pushOptions();
  });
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

function reviewOptions(measureIds: readonly string[]): ReviewRunOptions {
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

function sessionBody(): Record<string, unknown> {
  const measureIds = selectedMeasures();
  const options = reviewOptions(measureIds);
  return {
    symbol: symbolSelect!.value.trim(),
    timeframe: timeframeSelect!.value.trim(),
    measureIds,
    ...(options.entryCount !== undefined ? { entryCount: options.entryCount } : {}),
    ...(options.judges !== undefined ? { judges: options.judges } : {}),
    ...(options.targets !== undefined ? { targets: options.targets } : {}),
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

function connect(): void {
  stream?.close();
  stream = new EventSource("/api/monitor/stream");
  stream.onmessage = (event) => {
    applySnapshot(JSON.parse(event.data) as MonitorSnapshot);
  };
}

async function start(): Promise<void> {
  const symbol = symbolSelect!.value.trim();
  const timeframe = timeframeSelect!.value.trim();
  if (!isTimeFrame(timeframe) || symbol === "") {
    statusEl!.textContent = "请选择品种和周期";
    return;
  }
  armed = true;
  const response = await fetch("/api/monitor/session", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(sessionBody()),
  });
  const body = (await response.json()) as { error?: string };
  if (!response.ok) statusEl!.textContent = body.error ?? response.statusText;
}

async function stop(): Promise<void> {
  const response = await fetch("/api/monitor/session", { method: "DELETE" });
  const body = (await response.json()) as { error?: string };
  if (!response.ok) statusEl!.textContent = body.error ?? response.statusText;
}

async function pushOptions(): Promise<void> {
  if (applying || stopButton!.hidden) return;
  const measureIds = selectedMeasures();
  const options = reviewOptions(measureIds);
  const response = await fetch("/api/monitor/session", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      measureIds,
      ...(options.entryCount !== undefined ? { entryCount: options.entryCount } : {}),
      ...(options.judges !== undefined ? { judges: options.judges } : {}),
      ...(options.targets !== undefined ? { targets: options.targets } : {}),
    }),
  });
  const body = (await response.json()) as { error?: string };
  if (!response.ok) statusEl!.textContent = body.error ?? response.statusText;
}

function applySnapshot(snapshot: MonitorSnapshot): void {
  statusEl!.textContent = snapshot.status;
  startButton!.hidden = snapshot.running;
  stopButton!.hidden = !snapshot.running;
  if (snapshot.running && !armed) adoptSession(snapshot);
  journal = snapshot.journal;
  const key = `${snapshot.symbol}|${snapshot.timeframe}`;
  if (key !== paintedKey) {
    fitted = false;
    paintedKey = key;
  }
  if (snapshot.bars.length > 0) void paint(snapshot.bars, snapshot.timeframe);
  else renderTable();
}

function adoptSession(snapshot: MonitorSnapshot): void {
  applying = true;
  if (snapshot.symbol !== "") symbolSelect!.value = snapshot.symbol;
  if (isTimeFrame(snapshot.timeframe)) timeframeSelect!.value = snapshot.timeframe;
  for (const box of Array.from(checksEl!.querySelectorAll<HTMLInputElement>("input[data-measure]"))) {
    box.checked = snapshot.measureIds.includes(box.dataset.measure ?? "");
  }
  syncParams();
  if (snapshot.options.entryCount !== undefined) countSelect.value = String(snapshot.options.entryCount);
  const judges = new Set(snapshot.options.judges ?? []);
  for (const box of Array.from(judgesEl!.querySelectorAll<HTMLInputElement>("input[data-judge]"))) {
    if (snapshot.options.judges) box.checked = judges.has(box.dataset.judge as ScoreJudgeId);
  }
  const targets = snapshot.options.targets;
  if (targets?.measureSecondEntry) setTarget("measureSecondEntry", targets.measureSecondEntry);
  if (targets?.measureFailedBreakout) setTarget("measureFailedBreakout", targets.measureFailedBreakout);
  applying = false;
  armed = true;
}

function setTarget(functionId: string, value: string): void {
  const select = document.querySelector<HTMLSelectElement>(
    `select[data-role="target"][data-function-id="${functionId}"]`,
  );
  if (select) select.value = value;
}

async function paint(bars: readonly Bar[], timeframe: string): Promise<void> {
  const chart = await hostReady;
  host = chart;
  if (!mounted) {
    chart.mount(canvas!, { container: chartHost });
    mounted = true;
  }
  if (!isTimeFrame(timeframe)) return;
  chart.setBars(bars, timeframe, { fit: !fitted });
  fitted = true;
  const closed = closedBars(bars, timeframe, Math.floor(Date.now() / 1000));
  lastClosedTime = closed.length > 0 ? toTimeString(closed[closed.length - 1]!.time) : undefined;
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
      void removeTrade(row.key);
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
  const symbol = symbolSelect!.value.trim();
  const timeframe = timeframeSelect!.value.trim();
  const response = await fetch("/api/monitor/session/delete", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ symbol, timeframe, key }),
  });
  const body = (await response.json()) as { error?: string };
  if (!response.ok) statusEl!.textContent = body.error ?? response.statusText;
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
