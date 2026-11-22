import { datetimeLocalToUnix } from "../src/page/queryTime.js";
import {
  appendScoreHistory,
  deleteScoreHistory,
  parseScoreHistory,
  SCORE_HISTORY_STORAGE_KEY,
  serializeScoreHistory,
  type ScoreHistoryEntry,
} from "../src/page/scoreHistory.js";
import {
  joinScoreTime,
  parseScoreRanges,
  SCORE_MINUTES,
  SCORE_RANGE_STORAGE_KEY,
  serializeScoreRanges,
  splitScoreTime,
  type ScoreRangeDraft,
} from "../src/page/scoreRanges.js";
import {
  formatScoreRange,
  formatScoreSetup,
  mergePinnedScoreRows,
  pinScoreRow,
  scoreLiveKey,
  unpinScoreRow,
  type PinnedScoreRow,
  type ScoreMetric,
  type ScoreSortDirection,
  type ScoreSortKey,
  type ScoreTableRow,
} from "../src/page/scoreTable.js";
import {
  SCORE_FUNCTIONS,
  SECOND_ENTRY_JUDGES,
  type ScoreFunctionId,
  type ScoreJudgeId,
} from "../src/strategy/scoreCatalog.js";
import type { TakeProfitName } from "../src/utils/takeProfit.js";

type CatalogOption = { code: string; label: string };

type ScoreApiRow = {
  symbol: string;
  timeframe: string;
  from: number;
  to: number | null;
  functionId: string;
  functionLabel: string;
  count?: number;
  wins?: number;
  losses?: number;
  open?: number;
  unfilled?: number;
  winRate: number | null;
  avgPayoffRatio: number | null;
  expectancy: number | null;
  error?: string;
};

const METRIC_LABELS: Record<ScoreMetric, string> = {
  winRate: "胜率",
  expectancy: "数学期望",
  avgPayoffRatio: "盈亏比",
};

const COUNTS: { field: "count" | "wins" | "losses" | "open" | "unfilled"; label: string }[] = [
  { field: "count", label: "笔数" },
  { field: "wins", label: "胜" },
  { field: "losses", label: "负" },
  { field: "open", label: "持仓" },
  { field: "unfilled", label: "未成交" },
];

type TableColumn =
  | { kind: "sort"; key: ScoreSortKey; label: string }
  | { kind: "count"; field: (typeof COUNTS)[number]["field"]; label: string }
  | { kind: "setup"; label: string }
  | { kind: "error"; label: string }
  | { kind: "pin"; label: string };

type ScoreRequest = {
  symbols: string[];
  timeframes: string[];
  ranges: { from: number; to?: number }[];
  functions: { id: ScoreFunctionId; target?: TakeProfitName; judges?: ScoreJudgeId[]; entryCount?: number }[];
  overlap: { partial: boolean; nested: boolean; outer: boolean };
};

const DIMENSIONS: { key: ScoreSortKey; label: string }[] = [
  { key: "symbol", label: "品种" },
  { key: "timeframe", label: "周期" },
  { key: "range", label: "时间段" },
  { key: "functionId", label: "分析函数" },
];

const form = document.querySelector<HTMLFormElement>("#score-config");
const symbolSelect = document.querySelector<HTMLSelectElement>("#symbols");
const timeframeSelect = document.querySelector<HTMLSelectElement>("#timeframes");
const functionHost = document.querySelector<HTMLElement>("#functions");
const rangeList = document.querySelector<HTMLElement>("#range-list");
const statusEl = document.querySelector<HTMLElement>("#status");
const bar = document.querySelector<HTMLProgressElement>("#score-bar");
const head = document.querySelector<HTMLElement>("#score-head");
const body = document.querySelector<HTMLElement>("#score-body");
const historyHost = document.querySelector<HTMLElement>("#score-history");
const cancelButton = document.querySelector<HTMLButtonElement>("#cancel-score");
const saveButton = document.querySelector<HTMLButtonElement>("#save-score");

let rows: ScoreTableRow[] = [];
let pinned: PinnedScoreRow[] = [];
let history: ScoreHistoryEntry[] = [];
let loadedRows: ScoreTableRow[] = [];
let loadedId = "";
let runId = "";
let runRequest: ScoreRequest | null = null;
let scoring = false;
let sortKey: ScoreSortKey = "symbol";
let sortDirection: ScoreSortDirection = "asc";
let pollTimer = 0;
let pollToken = 0;

if (
  !form ||
  !symbolSelect ||
  !timeframeSelect ||
  !functionHost ||
  !rangeList ||
  !statusEl ||
  !bar ||
  !head ||
  !body ||
  !historyHost ||
  !cancelButton ||
  !saveButton
) {
  throw new Error("score page is missing a control");
}

restoreRanges();
restoreHistory();
renderFunctions();
document.querySelector("#add-range")?.addEventListener("click", () => {
  addRangeRow();
});
document.querySelector("#metrics")?.addEventListener("change", () => {
  renderTable();
});
form.addEventListener("submit", (event) => {
  event.preventDefault();
  void startJob();
});
cancelButton.addEventListener("click", () => {
  void cancelJob(true);
});
saveButton.addEventListener("click", () => {
  saveCurrent();
});

void loadCatalog();
renderTable();

async function loadCatalog(): Promise<void> {
  try {
    const response = await fetch("/api/catalog");
    const payload = (await response.json()) as {
      symbols?: CatalogOption[];
      timeframes?: CatalogOption[];
      error?: string;
    };
    if (!response.ok) {
      statusEl!.textContent = payload.error ?? response.statusText;
      return;
    }
    fillSelect(symbolSelect!, payload.symbols);
    fillSelect(timeframeSelect!, payload.timeframes);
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
  for (const item of options) {
    const option = document.createElement("option");
    option.value = item.code;
    option.textContent = `${item.label} (${item.code})`;
    select.append(option);
  }
}

function renderFunctions(): void {
  functionHost!.replaceChildren();
  for (const spec of SCORE_FUNCTIONS) {
    const block = document.createElement("div");
    block.className = "fn-block";
    const label = document.createElement("label");
    label.className = "check";
    const box = document.createElement("input");
    box.type = "checkbox";
    box.dataset.functionId = spec.id;
    label.append(box, document.createTextNode(spec.label));
    block.append(label);

    const sub = document.createElement("div");
    sub.className = "subchecks";
    if (spec.targets.length > 0) {
      const targetLabel = document.createElement("label");
      targetLabel.textContent = "止盈";
      const select = document.createElement("select");
      select.dataset.functionId = spec.id;
      select.dataset.role = "target";
      for (const target of spec.targets) {
        const option = document.createElement("option");
        option.value = target;
        option.textContent = target;
        select.append(option);
      }
      select.value = "TP1";
      targetLabel.append(select);
      sub.append(targetLabel);
    }
    if (spec.id === "measureSecondEntry") {
      const countLabel = document.createElement("label");
      countLabel.textContent = "次数";
      const count = document.createElement("select");
      count.dataset.functionId = spec.id;
      count.dataset.role = "entry-count";
      for (const value of [1, 2, 3]) {
        const option = document.createElement("option");
        option.value = String(value);
        option.textContent = String(value);
        count.append(option);
      }
      count.value = "2";
      countLabel.append(count);
      sub.append(countLabel);
      for (const judge of SECOND_ENTRY_JUDGES) {
        const judgeLabel = document.createElement("label");
        judgeLabel.className = "check";
        const judgeBox = document.createElement("input");
        judgeBox.type = "checkbox";
        judgeBox.checked = true;
        judgeBox.dataset.judge = judge.id;
        judgeLabel.append(judgeBox, document.createTextNode(judge.label));
        sub.append(judgeLabel);
      }
    }
    if (sub.childElementCount > 0) {
      block.append(sub);
      box.addEventListener("change", () => {
        sub.classList.toggle("is-open", box.checked);
      });
    }
    functionHost!.append(block);
  }
}

function restoreRanges(): void {
  const stored = readStoredRanges();
  if (stored.length === 0) {
    addRangeRow();
    return;
  }
  for (const range of stored) addRangeRow(range);
}

function readStoredRanges(): ScoreRangeDraft[] {
  try {
    return parseScoreRanges(localStorage.getItem(SCORE_RANGE_STORAGE_KEY));
  } catch {
    return [];
  }
}

function saveRanges(): void {
  const ranges: ScoreRangeDraft[] = [];
  const nodes = rangeList!.querySelectorAll<HTMLElement>(".range-row");
  for (let index = 0; index < nodes.length; index += 1) {
    const row = nodes[index]!;
    ranges.push({
      from: rangeTimeValue(row, "from"),
      to: rangeTimeValue(row, "to"),
    });
  }
  try {
    localStorage.setItem(SCORE_RANGE_STORAGE_KEY, serializeScoreRanges(ranges));
  } catch {
    // Private mode can reject storage. The fields still keep the current values.
  }
}

function addRangeRow(initial?: ScoreRangeDraft): void {
  const row = document.createElement("div");
  row.className = "range-row";
  const remove = document.createElement("button");
  remove.type = "button";
  remove.textContent = "删除";
  remove.addEventListener("click", () => {
    if (rangeList!.querySelectorAll(".range-row").length === 1) return;
    row.remove();
    saveRanges();
  });
  const fromLabel = document.createElement("label");
  fromLabel.textContent = "从";
  fromLabel.append(timeParts("from", initial?.from ?? ""));
  const toLabel = document.createElement("label");
  toLabel.textContent = "到";
  toLabel.append(timeParts("to", initial?.to ?? ""));
  row.append(fromLabel, toLabel, remove);
  rangeList!.append(row);
}

function restoreHistory(): void {
  try {
    history = parseScoreHistory(localStorage.getItem(SCORE_HISTORY_STORAGE_KEY));
  } catch {
    history = [];
  }
  const latest = history[history.length - 1];
  if (!latest) return;
  loadedId = latest.id;
  loadedRows = latest.rows;
  renderHistory();
}

function persistHistory(): void {
  try {
    localStorage.setItem(SCORE_HISTORY_STORAGE_KEY, serializeScoreHistory(history));
  } catch {
    // Private mode can reject storage. The in-memory list still updates.
  }
}

function renderHistory(): void {
  historyHost!.replaceChildren(
    ...history.map((entry) => {
      const item = document.createElement("div");
      item.className = "entry";
      const load = document.createElement("button");
      load.type = "button";
      load.textContent = `${formatSavedAt(entry.savedAt)} · ${entry.rows.length} 行`;
      if (entry.id === loadedId) load.classList.add("is-current");
      load.addEventListener("click", () => {
        loadedId = entry.id;
        loadedRows = entry.rows;
        renderHistory();
        renderTable();
      });
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "删除";
      remove.addEventListener("click", () => {
        history = deleteScoreHistory(history, entry.id);
        persistHistory();
        if (loadedId === entry.id) {
          loadedId = "";
          loadedRows = [];
        }
        renderHistory();
        renderTable();
      });
      item.append(load, remove);
      return item;
    }),
  );
}

function formatSavedAt(savedAt: string): string {
  return savedAt.replace("T", " ").replace(/:\d{2}(?:\.\d+)?Z$/, "");
}

function rowsToSave(): ScoreTableRow[] {
  const pinnedKeys = new Set(pinned.map((item) => item.sourceKey));
  const live = rows.filter((row) => !pinnedKeys.has(scoreLiveKey(runId, row)));
  return [...pinned, ...live].map((row) => ({
    symbol: row.symbol,
    timeframe: row.timeframe,
    range: row.range,
    functionId: row.functionId,
    count: row.count,
    wins: row.wins,
    losses: row.losses,
    open: row.open,
    unfilled: row.unfilled,
    winRate: row.winRate,
    expectancy: row.expectancy,
    avgPayoffRatio: row.avgPayoffRatio,
    ...(row.setup !== undefined ? { setup: row.setup } : {}),
    ...(row.error !== undefined ? { error: row.error } : {}),
  }));
}

function saveCurrent(): void {
  const snapshot = rowsToSave();
  if (snapshot.length === 0) {
    statusEl!.textContent = "没有可保存的结果";
    return;
  }
  history = appendScoreHistory(history, snapshot, new Date().toISOString(), crypto.randomUUID());
  persistHistory();
  renderHistory();
  statusEl!.textContent = "已保存";
}

function setScoring(active: boolean): void {
  scoring = active;
  cancelButton!.hidden = !active;
}

async function cancelJob(announce: boolean): Promise<void> {
  const id = runId;
  pollToken += 1;
  window.clearTimeout(pollTimer);
  setScoring(false);
  if (announce) showProgress(rows.length, Number(bar!.max) || 1, "已取消");
  if (!id) return;
  try {
    await fetch(`/api/score/${id}`, { method: "DELETE" });
  } catch {
    // The page already stopped. The worker stops when the DELETE lands.
  }
}

async function startJob(): Promise<void> {
  if (scoring) await cancelJob(false);
  let request: ReturnType<typeof readRequest>;
  try {
    request = readRequest();
  } catch (err) {
    statusEl!.textContent = err instanceof Error ? err.message : String(err);
    return;
  }
  saveRanges();
  const total = request.symbols.length
    * request.timeframes.length
    * request.ranges.length
    * request.functions.length;
  showProgress(0, total, `考核 0/${total} · 计算中`, true);
  let response: Response;
  try {
    response = await fetch("/api/score", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(request),
    });
  } catch (err) {
    statusEl!.textContent = err instanceof Error ? err.message : String(err);
    return;
  }
  const payload = (await response.json()) as { id?: string; error?: string };
  if (!response.ok || !payload.id) {
    statusEl!.textContent = payload.error ?? response.statusText;
    return;
  }
  runId = payload.id;
  runRequest = request;
  rows = [];
  renderTable();
  setScoring(true);
  pollToken += 1;
  await poll(payload.id, pollToken);
}

function readRequest(): ScoreRequest {
  const symbols = selected(symbolSelect!);
  const timeframes = selected(timeframeSelect!);
  const functionIds = checkedFunctions();
  if (symbols.length === 0 || timeframes.length === 0 || functionIds.length === 0) {
    throw new Error("选择品种、周期和分析函数");
  }
  const ranges = readRanges();
  if (ranges.length === 0) throw new Error("至少保留一组时间");
  return {
    symbols,
    timeframes,
    ranges,
    functions: functionIds.map((id) => {
      const spec = SCORE_FUNCTIONS.find((item) => item.id === id)!;
      const select = functionHost!.querySelector<HTMLSelectElement>(
        `select[data-role="target"][data-function-id="${id}"]`,
      );
      const chosen: { id: ScoreFunctionId; target?: TakeProfitName; judges?: ScoreJudgeId[]; entryCount?: number } = {
        id: spec.id,
      };
      if (spec.targets.length > 0 && select) chosen.target = select.value as TakeProfitName;
      if (spec.id === "measureSecondEntry") {
        chosen.judges = checkedJudges();
        const count = functionHost!.querySelector<HTMLSelectElement>(
          `select[data-role="entry-count"][data-function-id="${id}"]`,
        );
        chosen.entryCount = Number(count?.value ?? "2");
      }
      return chosen;
    }),
    overlap: {
      partial: checked("#partial"),
      nested: checked("#nested"),
      outer: checked("#outer"),
    },
  };
}

function timeParts(role: "from" | "to", value: string): HTMLElement {
  const parts = splitScoreTime(value);
  const wrap = document.createElement("span");
  wrap.className = "time-parts";
  const date = document.createElement("input");
  date.type = "date";
  date.dataset.role = `${role}-date`;
  date.value = parts.date;
  const hour = document.createElement("select");
  hour.dataset.role = `${role}-hour`;
  hour.setAttribute("aria-label", "时");
  for (let index = 0; index < 24; index += 1) {
    const option = document.createElement("option");
    option.value = String(index).padStart(2, "0");
    option.textContent = option.value;
    hour.append(option);
  }
  hour.value = parts.hour;
  const minute = document.createElement("select");
  minute.dataset.role = `${role}-minute`;
  minute.setAttribute("aria-label", "分");
  for (const item of SCORE_MINUTES) {
    const option = document.createElement("option");
    option.value = item;
    option.textContent = item;
    minute.append(option);
  }
  minute.value = parts.minute;
  for (const field of [date, hour, minute]) field.addEventListener("change", saveRanges);
  wrap.append(date, hour, minute);
  return wrap;
}

function rangeTimeValue(row: HTMLElement, role: "from" | "to"): string {
  return joinScoreTime({
    date: row.querySelector<HTMLInputElement>(`[data-role="${role}-date"]`)!.value,
    hour: row.querySelector<HTMLSelectElement>(`[data-role="${role}-hour"]`)!.value,
    minute: row.querySelector<HTMLSelectElement>(`[data-role="${role}-minute"]`)!.value,
  });
}

function readRanges(): { from: number; to?: number }[] {
  const ranges: { from: number; to?: number }[] = [];
  const rows = rangeList!.querySelectorAll<HTMLElement>(".range-row");
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index]!;
    const fromValue = rangeTimeValue(row, "from");
    const toValue = rangeTimeValue(row, "to");
    const from = datetimeLocalToUnix(fromValue);
    if (from === undefined) throw new Error("每组时间都要填写开始");
    const to = datetimeLocalToUnix(toValue);
    ranges.push(to === undefined ? { from } : { from, to });
  }
  return ranges;
}

async function poll(id: string, token: number): Promise<void> {
  let response: Response;
  try {
    response = await fetch(`/api/score/${id}`);
  } catch (err) {
    if (token !== pollToken) return;
    setScoring(false);
    statusEl!.textContent = err instanceof Error ? err.message : String(err);
    return;
  }
  const payload = (await response.json()) as {
    status?: string;
    total?: number;
    rows?: ScoreApiRow[];
    error?: string;
  };
  if (token !== pollToken) return;
  if (!response.ok) {
    setScoring(false);
    statusEl!.textContent = payload.error ?? response.statusText;
    return;
  }
  rows = (payload.rows ?? []).map((row) => toTableRow(row, runRequest));
  renderTable();
  const total = payload.total && payload.total > 0 ? payload.total : rows.length;
  const done = rows.length;
  if (payload.status === "running") {
    const latest = rows[rows.length - 1];
    const note = latest?.error === "no bars" ? "无 K 线 · " : "";
    const computing = done === 0 ? " · 计算中" : "";
    showProgress(done, total, `${note}考核 ${done}/${total}${computing}`, done === 0);
    pollTimer = window.setTimeout(() => {
      void poll(id, token);
    }, 1000);
    return;
  }
  setScoring(false);
  if (payload.status === "cancelled") {
    showProgress(done, total, "已取消");
    return;
  }
  if (payload.status === "error") {
    showProgress(done, total, payload.error ?? "考核失败");
    return;
  }
  showProgress(total, total, "考核完成");
}

function showProgress(done: number, total: number, text: string, waiting = false): void {
  bar!.hidden = false;
  bar!.max = Math.max(total, 1);
  if (waiting) bar!.removeAttribute("value");
  else bar!.value = Math.min(done, bar!.max);
  statusEl!.textContent = text;
}

function toTableRow(row: ScoreApiRow, request: ScoreRequest | null): ScoreTableRow {
  const chosen = request?.functions.find((item) => item.id === row.functionId);
  return {
    symbol: row.symbol,
    timeframe: row.timeframe,
    range: formatScoreRange(row.from, row.to),
    functionId: row.functionLabel || row.functionId,
    setup: formatScoreSetup({
      overlap: request?.overlap ?? { partial: false, nested: false, outer: false },
      ...(chosen?.target !== undefined ? { target: chosen.target } : {}),
      ...(chosen?.entryCount !== undefined ? { entryCount: chosen.entryCount } : {}),
      ...(chosen?.judges !== undefined ? { judges: chosen.judges } : {}),
    }),
    count: row.count ?? 0,
    wins: row.wins ?? 0,
    losses: row.losses ?? 0,
    open: row.open ?? 0,
    unfilled: row.unfilled ?? 0,
    winRate: row.winRate,
    expectancy: row.expectancy,
    avgPayoffRatio: row.avgPayoffRatio,
    ...(row.error !== undefined ? { error: row.error } : {}),
  };
}

function renderTable(): void {
  const metrics = selectedMetrics();
  const columns: TableColumn[] = [
    ...DIMENSIONS.map((column) => ({ kind: "sort" as const, key: column.key, label: column.label })),
    { kind: "setup", label: "条件" },
    ...COUNTS.map((column) => ({ kind: "count" as const, field: column.field, label: column.label })),
    ...metrics.map((metric) => ({ kind: "sort" as const, key: metric, label: METRIC_LABELS[metric] })),
  ];
  if (rows.some((row) => row.error) || pinned.some((row) => row.error) || loadedRows.some((row) => row.error)) {
    columns.push({ kind: "error", label: "错误" });
  }
  columns.push({ kind: "pin", label: "固定" });
  const pinnedKeys = new Set(pinned.map((item) => item.sourceKey));
  const live = rows.filter((row) => !pinnedKeys.has(scoreLiveKey(runId, row)));
  const visible = [...loadedRows, ...mergePinnedScoreRows(pinned, live, sortKey, sortDirection)];
  const header = document.createElement("tr");
  for (const column of columns) {
    const cell = document.createElement("th");
    if (column.kind !== "sort") {
      cell.textContent = column.label;
      cell.classList.add("plain");
      header.append(cell);
      continue;
    }
    const mark = column.key === sortKey ? (sortDirection === "asc" ? " ↑" : " ↓") : "";
    cell.textContent = `${column.label}${mark}`;
    cell.addEventListener("click", () => {
      if (sortKey === column.key) {
        sortDirection = sortDirection === "asc" ? "desc" : "asc";
      } else {
        sortKey = column.key;
        sortDirection = "asc";
      }
      renderTable();
    });
    header.append(cell);
  }
  head!.replaceChildren(header);
  if (visible.length === 0) {
    const empty = document.createElement("tr");
    const cell = document.createElement("td");
    cell.colSpan = columns.length;
    cell.className = "empty";
    cell.textContent = "尚无结果";
    empty.append(cell);
    body!.replaceChildren(empty);
    return;
  }
  body!.replaceChildren(
    ...visible.map((row, index) => {
      const tr = document.createElement("tr");
      const sourceKey = pinnedSourceKey(row);
      if (index < loadedRows.length) tr.className = "saved";
      else if (sourceKey) tr.className = "pinned";
      for (const column of columns) {
        const cell = document.createElement("td");
        if (column.kind === "pin") cell.append(pinButton(row, sourceKey));
        else if (column.kind === "setup") cell.textContent = row.setup ?? "";
        else if (column.kind === "error") cell.textContent = row.error ?? "";
        else if (column.kind === "count") cell.textContent = String(row[column.field]);
        else cell.textContent = cellText(row, column.key);
        tr.append(cell);
      }
      return tr;
    }),
  );
}

function pinnedSourceKey(row: ScoreTableRow): string {
  if (!("sourceKey" in row)) return "";
  const value = (row as PinnedScoreRow).sourceKey;
  return typeof value === "string" ? value : "";
}

function pinButton(row: ScoreTableRow, sourceKey: string): HTMLButtonElement | string {
  if (sourceKey) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "pin";
    button.textContent = "取消固定";
    button.addEventListener("click", () => {
      pinned = unpinScoreRow(pinned, sourceKey);
      renderTable();
    });
    return button;
  }
  if (row.error) return "";
  const button = document.createElement("button");
  button.type = "button";
  button.className = "pin";
  button.textContent = "固定";
  button.addEventListener("click", () => {
    pinned = pinScoreRow(pinned, row, scoreLiveKey(runId, row));
    renderTable();
  });
  return button;
}

function cellText(row: ScoreTableRow, key: ScoreSortKey): string {
  if (key === "winRate") return formatRate(row.winRate);
  if (key === "expectancy") return formatNumber(row.expectancy);
  if (key === "avgPayoffRatio") return formatNumber(row.avgPayoffRatio);
  return row[key];
}

function formatRate(value: number | null): string {
  return value === null ? "—" : `${(value * 100).toFixed(1)}%`;
}

function formatNumber(value: number | null): string {
  return value === null ? "—" : value.toFixed(2);
}

function selectedMetrics(): ScoreMetric[] {
  const inputs = document.querySelectorAll<HTMLInputElement>("#metrics input:checked");
  const metrics: ScoreMetric[] = [];
  for (let index = 0; index < inputs.length; index += 1) {
    metrics.push(inputs[index]!.dataset.metric as ScoreMetric);
  }
  return metrics;
}

function checkedFunctions(): ScoreFunctionId[] {
  const boxes = functionHost!.querySelectorAll<HTMLInputElement>("input[data-function-id]:checked");
  const ids: ScoreFunctionId[] = [];
  for (let index = 0; index < boxes.length; index += 1) {
    ids.push(boxes[index]!.dataset.functionId as ScoreFunctionId);
  }
  return ids;
}

function checkedJudges(): ScoreJudgeId[] {
  const boxes = functionHost!.querySelectorAll<HTMLInputElement>("input[data-judge]:checked");
  const ids: ScoreJudgeId[] = [];
  for (let index = 0; index < boxes.length; index += 1) {
    ids.push(boxes[index]!.dataset.judge as ScoreJudgeId);
  }
  return ids;
}

function selected(select: HTMLSelectElement): string[] {
  const values: string[] = [];
  for (let index = 0; index < select.selectedOptions.length; index += 1) {
    values.push(select.selectedOptions[index]!.value);
  }
  return values;
}

function checked(selector: string): boolean {
  return document.querySelector<HTMLInputElement>(selector)?.checked === true;
}
