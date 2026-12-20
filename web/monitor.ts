import { createDefaultChartHost, type ChartHost } from "../src/chart/host.js";
import { closedBars } from "../src/page/closedBars.js";
import {
  formatSessionStart,
  journalToReports,
  MONITOR_BAR_COUNT,
  monitorRows,
  monitorSummary,
  type MonitorJournalFile,
  type MonitorSummary,
} from "../src/page/monitorJournal.js";
import type { ReviewRunOptions } from "../src/page/reviewModel.js";
import { SCORE_FUNCTIONS, SECOND_ENTRY_JUDGES, type ScoreJudgeId } from "../src/strategy/scoreCatalog.js";
import type { Bar, TimeFrame } from "../src/types/bars.js";
import { isTimeFrame, timeframeSeconds } from "../src/types/bars.js";
import { toTimeString, toUnixSeconds } from "../src/utils/time.js";
import { isTakeProfitName, type TakeProfitName } from "../src/utils/takeProfit.js";

type CatalogOption = { code: string; label: string };

type MonitorSessionView = {
  id: string;
  name: string;
  startedAt: string;
  startingCapital: number;
  maxRiskRatio: number;
  maxMarginRatio: number | null;
  detectFrom: string;
  equity: number;
  live: boolean;
};

type MonitorSnapshot = {
  running: boolean;
  symbol: string;
  timeframe: string;
  measureIds: string[];
  options: ReviewRunOptions;
  bars: Bar[];
  journal: MonitorJournalFile | null;
  session: MonitorSessionView | null;
  status: string;
};

type SessionListItem = {
  id: string;
  name: string;
  symbol: string;
  timeframe: string;
  startedAt: string;
  detectFrom: string;
  status: "running" | "stopped";
  summary: MonitorSummary & { equity: number };
};

type SessionDetail = SessionListItem & {
  lastBarTime: string | null;
  startingCapital: number;
  maxRiskRatio: number;
  maxMarginRatio: number | null;
  live: boolean;
  measureIds: string[];
  options: ReviewRunOptions;
  journal: MonitorJournalFile;
};

const form = document.querySelector<HTMLFormElement>("#monitor");
const symbolSelect = document.querySelector<HTMLSelectElement>("#symbol");
const timeframeSelect = document.querySelector<HTMLSelectElement>("#timeframe");
const capitalInput = document.querySelector<HTMLInputElement>("#capital");
const riskInput = document.querySelector<HTMLInputElement>("#risk-percent");
const marginInput = document.querySelector<HTMLInputElement>("#margin-percent");
const liveInput = document.querySelector<HTMLInputElement>("#live");
const accountEl = document.querySelector<HTMLParagraphElement>("#account");
const nameInput = document.querySelector<HTMLInputElement>("#session-name");
const sessionToggle = document.querySelector<HTMLButtonElement>("#session-toggle");
const sessionPanel = document.querySelector<HTMLElement>("#session-panel");
const sessionList = document.querySelector<HTMLElement>("#session-list");
const startButton = document.querySelector<HTMLButtonElement>("#start");
const resumeButton = document.querySelector<HTMLButtonElement>("#resume");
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
  !capitalInput ||
  !riskInput ||
  !liveInput ||
  !accountEl ||
  !nameInput ||
  !sessionToggle ||
  !sessionPanel ||
  !sessionList ||
  !startButton ||
  !resumeButton ||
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
let fitted = false;
let paintedKey = "";
let journal: MonitorJournalFile | null = null;
let sessionView: MonitorSessionView | null = null;
let lastClosedTime: string | undefined;
let stream: EventSource | null = null;
let catalog: SessionListItem[] = [];
let runningSnaps: MonitorSnapshot[] = [];
let selectedId: string | null = null;
let showEpoch = 0;
const DRAWER_KEY = "monitor-session-drawer";

form.addEventListener("submit", (event) => {
  event.preventDefault();
  void start();
});

stopButton.addEventListener("click", () => {
  void stop();
});

resumeButton.addEventListener("click", () => {
  void resume();
});

sessionToggle.addEventListener("click", () => {
  const open = sessionPanel!.hidden;
  setDrawer(open);
});

if (sessionStorage.getItem(DRAWER_KEY) === "open") setDrawer(true);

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

void loadAccount();
setInterval(() => {
  void loadAccount();
}, 5_000);
void loadCatalog().finally(() => {
  void loadSessions().finally(() => connect());
});

function setDrawer(open: boolean): void {
  sessionPanel!.hidden = !open;
  sessionToggle!.setAttribute("aria-expanded", open ? "true" : "false");
  sessionStorage.setItem(DRAWER_KEY, open ? "open" : "closed");
}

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

function sessionBody(): Record<string, unknown> | undefined {
  const riskPercent = Number(riskInput!.value);
  const marginPercent = Number(marginInput!.value);
  if (!Number.isFinite(riskPercent) || !(riskPercent > 0) || riskPercent > 100) {
    statusEl!.textContent = "单笔风险必须大于 0 且不超过 100";
    return undefined;
  }
  if (!Number.isFinite(marginPercent) || !(marginPercent > 0) || marginPercent > 100) {
    statusEl!.textContent = "持仓保证金必须大于 0 且不超过 100";
    return undefined;
  }
  const measureIds = selectedMeasures();
  const options = reviewOptions(measureIds);
  return {
    symbol: symbolSelect!.value.trim(),
    timeframe: timeframeSelect!.value.trim(),
    maxRiskPercent: riskPercent,
    maxMarginPercent: marginPercent,
    live: liveInput!.checked,
    name: nameInput!.value,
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

async function loadAccount(): Promise<void> {
  try {
    const response = await fetch("/api/monitor/account");
    const body = (await response.json()) as {
      login?: number;
      server?: string;
      balance?: number;
      equity?: number;
      error?: string;
    };
    if (!response.ok) {
      accountEl!.textContent = body.error ?? "账户未能读取";
      return;
    }
    if (typeof body.balance === "number") capitalInput!.value = String(body.balance);
    accountEl!.textContent = `${body.login ?? ""} · ${body.server ?? ""} · 余额 ${body.balance ?? "—"} · 权益 ${body.equity ?? "—"}`;
  } catch (err) {
    accountEl!.textContent = err instanceof Error ? err.message : String(err);
  }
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
    applyStream(JSON.parse(event.data) as { sessions: MonitorSnapshot[] });
  };
}

async function loadSessions(): Promise<void> {
  const response = await fetch("/api/monitor/sessions");
  const body = (await response.json()) as { sessions?: SessionListItem[]; error?: string };
  if (!response.ok) {
    statusEl!.textContent = body.error ?? response.statusText;
    return;
  }
  catalog = body.sessions ?? [];
  renderSessionList();
  syncStopButton();
  if (selectedId && selectedRunning()) return;
  if (selectedId && catalog.some((item) => item.id === selectedId && item.status === "stopped")) {
    void showStopped(selectedId);
    return;
  }
  if (selectedId === null && catalog[0]) void selectSession(catalog[0].id, true);
}

async function start(): Promise<void> {
  const symbol = symbolSelect!.value.trim();
  const timeframe = timeframeSelect!.value.trim();
  if (!isTimeFrame(timeframe) || symbol === "") {
    statusEl!.textContent = "请选择品种和周期";
    return;
  }
  const bodyPayload = sessionBody();
  if (bodyPayload === undefined) return;
  const response = await fetch("/api/monitor/session", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(bodyPayload),
  });
  const body = (await response.json()) as { id?: string; error?: string };
  if (!response.ok) {
    statusEl!.textContent = body.error ?? response.statusText;
    return;
  }
  if (body.id) {
    selectedId = body.id;
    await loadSessions();
  }
}

async function resume(): Promise<void> {
  if (!selectedId) return;
  const response = await fetch("/api/monitor/session/resume", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id: selectedId }),
  });
  const body = (await response.json()) as { error?: string };
  if (!response.ok) {
    statusEl!.textContent = body.error ?? response.statusText;
    return;
  }
  await loadSessions();
  void selectSession(selectedId, true);
}

async function stop(): Promise<void> {
  if (!selectedId) return;
  const response = await fetch(`/api/monitor/session?id=${encodeURIComponent(selectedId)}`, {
    method: "DELETE",
  });
  const body = (await response.json()) as { error?: string };
  if (!response.ok) {
    statusEl!.textContent = body.error ?? response.statusText;
    return;
  }
  await loadSessions();
  void selectSession(selectedId, true);
}

function selectedRunning(): MonitorSnapshot | undefined {
  return runningSnaps.find((snap) => snap.session?.id === selectedId);
}

function applyStream(payload: { sessions: MonitorSnapshot[] }): void {
  const previous = new Set(
    catalog.filter((item) => item.status === "running").map((item) => item.id),
  );
  runningSnaps = payload.sessions;
  const next = new Set(
    runningSnaps.flatMap((snap) => (snap.session ? [snap.session.id] : [])),
  );
  const changed = previous.size !== next.size || [...next].some((id) => !previous.has(id));
  for (const snap of runningSnaps) {
    const item = catalog.find((row) => row.id === snap.session?.id);
    if (!item || !snap.journal || !snap.session) continue;
    item.status = "running";
    item.summary = { ...monitorSummary(snap.journal), equity: snap.session.equity };
  }
  renderSessionList();
  if (changed) void loadSessions();
  const running = selectedRunning();
  if (running) showRunning(running, false);
  syncStopButton();
}

function syncStopButton(): void {
  const running = selectedRunning() !== undefined;
  stopButton!.hidden = !running;
  resumeButton!.hidden = running || sessionView?.live !== true || selectedId === null;
}

async function selectSession(id: string, adopt: boolean): Promise<void> {
  selectedId = id;
  renderSessionList();
  syncStopButton();
  const running = selectedRunning();
  if (running) {
    showRunning(running, adopt);
    return;
  }
  await showStopped(id);
}

function showRunning(snap: MonitorSnapshot, adopt: boolean): void {
  if (snap.session?.id !== selectedId) return;
  showEpoch += 1;
  if (adopt) adoptSession(snap);
  statusEl!.textContent = snap.status;
  journal = snap.journal;
  sessionView = snap.session;
  const key = `${snap.session?.id ?? ""}|${snap.symbol}|${snap.timeframe}`;
  if (key !== paintedKey) {
    fitted = false;
    paintedKey = key;
  }
  if (snap.bars.length > 0 && isTimeFrame(snap.timeframe)) void paint(snap.bars, snap.timeframe);
  else renderTable();
  syncStopButton();
}

async function showStopped(id: string): Promise<void> {
  const epoch = ++showEpoch;
  const response = await fetch(`/api/monitor/sessions/${encodeURIComponent(id)}`);
  const detail = (await response.json()) as SessionDetail & { error?: string };
  if (epoch !== showEpoch || selectedId !== id) return;
  if (!response.ok) {
    statusEl!.textContent = detail.error ?? response.statusText;
    return;
  }
  journal = detail.journal;
  sessionView = {
    id: detail.id,
    name: detail.name,
    startedAt: detail.startedAt,
    startingCapital: detail.startingCapital,
    maxRiskRatio: detail.maxRiskRatio,
    maxMarginRatio: detail.maxMarginRatio,
    detectFrom: detail.detectFrom,
    equity: detail.summary.equity,
    live: detail.live,
  };
  adoptConditions({
    name: detail.name,
    symbol: detail.symbol,
    timeframe: detail.timeframe,
    startingCapital: detail.startingCapital,
    maxRiskRatio: detail.maxRiskRatio,
    maxMarginRatio: detail.maxMarginRatio,
    live: detail.live,
    measureIds: detail.measureIds,
    options: detail.options,
  });
  statusEl!.textContent = "已停止";
  renderTable();
  syncStopButton();
  if (!detail.lastBarTime || !isTimeFrame(detail.timeframe)) {
    await clearMarks();
    return;
  }
  const from = toUnixSeconds(detail.detectFrom) - MONITOR_BAR_COUNT * timeframeSeconds(detail.timeframe);
  const to = toUnixSeconds(detail.lastBarTime);
  const barsResponse = await fetch(
    `/api/bars?symbol=${encodeURIComponent(detail.symbol)}&timeframe=${encodeURIComponent(detail.timeframe)}&from=${from}&to=${to}`,
  );
  const barsBody = (await barsResponse.json()) as { data?: Bar[]; error?: string };
  if (epoch !== showEpoch || selectedId !== id) return;
  if (!barsResponse.ok || !barsBody.data) {
    statusEl!.textContent = barsBody.error ?? "K线未能读取";
    await clearMarks();
    return;
  }
  const key = `${detail.id}|${detail.symbol}|${detail.timeframe}`;
  if (key !== paintedKey) {
    fitted = false;
    paintedKey = key;
  }
  await paint(barsBody.data, detail.timeframe);
}

function renderSessionList(): void {
  sessionList!.replaceChildren();
  for (const item of catalog) {
    const li = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    if (item.id === selectedId) button.setAttribute("aria-current", "true");
    const name = document.createElement("span");
    name.textContent = item.name;
    const meta = document.createElement("span");
    meta.className = "session-meta";
    meta.textContent = `${formatSessionStart(item.startedAt)} · ${item.status === "running" ? "进行中" : "已停止"} · ${item.summary.count} 单 · ${formatPnl(item.summary.totalPnl)}`;
    button.className = "session-open";
    button.append(name, meta);
    button.addEventListener("click", () => {
      void selectSession(item.id, true);
    });
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "session-delete";
    remove.textContent = "删除";
    remove.setAttribute("aria-label", `删除 ${item.name}`);
    remove.addEventListener("click", () => {
      void removeSession(item.id);
    });
    li.append(button, remove);
    sessionList!.append(li);
  }
}

function adoptSession(snapshot: MonitorSnapshot): void {
  if (!snapshot.session) return;
  adoptConditions({
    name: snapshot.session.name,
    symbol: snapshot.symbol,
    timeframe: snapshot.timeframe,
    startingCapital: snapshot.session.startingCapital,
    maxRiskRatio: snapshot.session.maxRiskRatio,
    maxMarginRatio: snapshot.session.maxMarginRatio,
    live: snapshot.session.live,
    measureIds: snapshot.measureIds,
    options: snapshot.options,
  });
}

function adoptConditions(input: {
  name: string;
  symbol: string;
  timeframe: string;
  startingCapital: number;
  maxRiskRatio: number;
  maxMarginRatio: number | null;
  live?: boolean;
  measureIds: readonly string[];
  options: ReviewRunOptions;
}): void {
  nameInput!.value = input.name;
  symbolSelect!.value = input.symbol;
  timeframeSelect!.value = input.timeframe;
  capitalInput!.value = String(input.startingCapital);
  riskInput!.value = formatRiskPercent(input.maxRiskRatio);
  marginInput!.value = input.maxMarginRatio === null ? "" : formatRiskPercent(input.maxMarginRatio);
  liveInput!.checked = input.live === true;
  for (const box of Array.from(checksEl!.querySelectorAll<HTMLInputElement>("input[data-measure]"))) {
    box.checked = input.measureIds.includes(box.dataset.measure ?? "");
  }
  syncParams();
  countSelect.value = String(input.options.entryCount ?? 2);
  const judges = new Set(input.options.judges ?? []);
  for (const box of Array.from(judgesEl!.querySelectorAll<HTMLInputElement>("input[data-judge]"))) {
    box.checked = judges.has(box.dataset.judge as ScoreJudgeId);
  }
  setTarget("measureSecondEntry", input.options.targets?.measureSecondEntry ?? "TP1");
  setTarget("measureFailedBreakout", input.options.targets?.measureFailedBreakout ?? "TP1");
}

function formatRiskPercent(ratio: number): string {
  return String(Math.round(ratio * 1000) / 10);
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
  chart.setMarks(
    sessionView
      ? [{ time: sessionView.detectFrom, label: formatSessionStart(sessionView.startedAt) }]
      : [],
  );
  renderTable();
}

async function clearMarks(): Promise<void> {
  const chart = host ?? (await hostReady);
  host = chart;
  chart.setReports([]);
  chart.setMarks([]);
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
  const account = sessionView
    ? [
        sessionView.name,
        `开始 ${formatSessionStart(sessionView.startedAt)}`,
        `权益 ${formatEquity(sessionView.equity)}`,
      ]
    : [];
  line.textContent = [
    ...account,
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
  for (const label of ["形态", "Basis", "方向", "Judge", "手数", "入场", "止损", "止盈", "离场", "状态", "盈亏", ""]) {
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
      judgeText(row.judges),
      formatLots(row.lots),
      formatPrice(row.entry),
      formatPrice(row.stop),
      formatPrice(row.target),
      row.exit,
      row.status,
      formatPnl(row.pnl),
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

async function removeSession(id: string): Promise<void> {
  const response = await fetch(`/api/monitor/sessions/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  const body = (await response.json()) as { error?: string };
  if (!response.ok) {
    statusEl!.textContent = body.error ?? response.statusText;
    return;
  }
  if (selectedId === id) {
    selectedId = null;
    journal = null;
    sessionView = null;
    showEpoch += 1;
    renderTable();
    syncStopButton();
    await clearMarks();
  }
  await loadSessions();
}

async function removeTrade(key: string): Promise<void> {
  if (!selectedId) return;
  const response = await fetch("/api/monitor/session/delete", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id: selectedId, key }),
  });
  const body = (await response.json()) as { error?: string };
  if (!response.ok) {
    statusEl!.textContent = body.error ?? response.statusText;
    return;
  }
  if (!selectedRunning() && selectedId) void showStopped(selectedId);
  void loadSessions();
}

function judgeText(value: string): string {
  if (value === "无") return value;
  return value
    .split(" ")
    .map((id) => SECOND_ENTRY_JUDGES.find((judge) => judge.id === id)?.label ?? id)
    .join(" ");
}

function formatEquity(value: number): string {
  return String(Math.round(value * 100) / 100);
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

function formatLots(value: number | null): string {
  if (value === null) return "—";
  return String(Math.round(value * 1e8) / 1e8);
}

function formatPnl(value: number | null): string {
  if (value === null) return "—";
  const rounded = Math.round(value * 100) / 100;
  return rounded > 0 ? `+${rounded}` : String(rounded);
}
