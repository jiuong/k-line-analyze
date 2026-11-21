import { datetimeLocalToUnix } from "../src/page/queryTime.js";
import {
  formatScoreRange,
  sortScoreRows,
  type ScoreMetric,
  type ScoreSortDirection,
  type ScoreSortKey,
  type ScoreTableRow,
} from "../src/page/scoreTable.js";
import { SCORE_FUNCTIONS, type ScoreFunctionId } from "../src/strategy/scoreCatalog.js";
import type { TakeProfitName } from "../src/utils/takeProfit.js";

type CatalogOption = { code: string; label: string };

type ScoreApiRow = {
  symbol: string;
  timeframe: string;
  from: number;
  to: number | null;
  functionId: string;
  functionLabel: string;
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

const DIMENSIONS: { key: ScoreSortKey; label: string }[] = [
  { key: "symbol", label: "品种" },
  { key: "timeframe", label: "周期" },
  { key: "range", label: "时间段" },
  { key: "functionId", label: "分析函数" },
];

const form = document.querySelector<HTMLFormElement>("#score-config");
const symbolSelect = document.querySelector<HTMLSelectElement>("#symbols");
const timeframeSelect = document.querySelector<HTMLSelectElement>("#timeframes");
const functionSelect = document.querySelector<HTMLSelectElement>("#functions");
const rangeList = document.querySelector<HTMLElement>("#range-list");
const targetHost = document.querySelector<HTMLElement>("#targets");
const statusEl = document.querySelector<HTMLElement>("#status");
const head = document.querySelector<HTMLElement>("#score-head");
const body = document.querySelector<HTMLElement>("#score-body");

let rows: ScoreTableRow[] = [];
let sortKey: ScoreSortKey = "symbol";
let sortDirection: ScoreSortDirection = "asc";
let pollTimer = 0;

if (
  !form ||
  !symbolSelect ||
  !timeframeSelect ||
  !functionSelect ||
  !rangeList ||
  !targetHost ||
  !statusEl ||
  !head ||
  !body
) {
  throw new Error("score page is missing a control");
}

addRangeRow();
fillFunctions();
functionSelect.addEventListener("change", renderTargets);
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

function fillFunctions(): void {
  functionSelect!.replaceChildren();
  for (const item of SCORE_FUNCTIONS) {
    const option = document.createElement("option");
    option.value = item.id;
    option.textContent = item.label;
    functionSelect!.append(option);
  }
}

function renderTargets(): void {
  targetHost!.replaceChildren();
  for (const id of selected(functionSelect!)) {
    const spec = SCORE_FUNCTIONS.find((item) => item.id === id);
    if (!spec || spec.targets.length === 0) continue;
    const label = document.createElement("label");
    label.textContent = `${spec.label} 止盈`;
    const select = document.createElement("select");
    select.dataset.functionId = spec.id;
    for (const target of spec.targets) {
      const option = document.createElement("option");
      option.value = target;
      option.textContent = target;
      select.append(option);
    }
    select.value = "TP1";
    label.append(select);
    targetHost!.append(label);
  }
}

function addRangeRow(): void {
  const row = document.createElement("div");
  row.className = "range-row";
  const from = document.createElement("input");
  from.type = "datetime-local";
  from.dataset.role = "from";
  const to = document.createElement("input");
  to.type = "datetime-local";
  to.dataset.role = "to";
  const remove = document.createElement("button");
  remove.type = "button";
  remove.textContent = "删除";
  remove.addEventListener("click", () => {
    if (rangeList!.querySelectorAll(".range-row").length === 1) return;
    row.remove();
  });
  const fromLabel = document.createElement("label");
  fromLabel.textContent = "从";
  fromLabel.append(from);
  const toLabel = document.createElement("label");
  toLabel.textContent = "到";
  toLabel.append(to);
  row.append(fromLabel, toLabel, remove);
  rangeList!.append(row);
}

async function startJob(): Promise<void> {
  window.clearTimeout(pollTimer);
  let request: ReturnType<typeof readRequest>;
  try {
    request = readRequest();
  } catch (err) {
    statusEl!.textContent = err instanceof Error ? err.message : String(err);
    return;
  }
  statusEl!.textContent = "考核进行中";
  const response = await fetch("/api/score", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(request),
  });
  const payload = (await response.json()) as { id?: string; error?: string };
  if (!response.ok || !payload.id) {
    statusEl!.textContent = payload.error ?? response.statusText;
    return;
  }
  await poll(payload.id);
}

function readRequest(): {
  symbols: string[];
  timeframes: string[];
  ranges: { from: number; to?: number }[];
  functions: { id: ScoreFunctionId; target?: TakeProfitName }[];
  overlap: { partial: boolean; nested: boolean; outer: boolean };
} {
  const symbols = selected(symbolSelect!);
  const timeframes = selected(timeframeSelect!);
  const functionIds = selected(functionSelect!);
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
      const select = targetHost!.querySelector<HTMLSelectElement>(
        `select[data-function-id="${id}"]`,
      );
      if (spec.targets.length === 0 || !select) return { id: spec.id };
      return { id: spec.id, target: select.value as TakeProfitName };
    }),
    overlap: {
      partial: checked("#partial"),
      nested: checked("#nested"),
      outer: checked("#outer"),
    },
  };
}

function readRanges(): { from: number; to?: number }[] {
  const ranges: { from: number; to?: number }[] = [];
  const rows = rangeList!.querySelectorAll<HTMLElement>(".range-row");
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index]!;
    const fromValue = row.querySelector<HTMLInputElement>("[data-role=from]")!.value;
    const toValue = row.querySelector<HTMLInputElement>("[data-role=to]")!.value;
    const from = datetimeLocalToUnix(fromValue);
    if (from === undefined) throw new Error("每组时间都要填写开始");
    const to = datetimeLocalToUnix(toValue);
    ranges.push(to === undefined ? { from } : { from, to });
  }
  return ranges;
}

async function poll(id: string): Promise<void> {
  const response = await fetch(`/api/score/${id}`);
  const payload = (await response.json()) as {
    status?: string;
    rows?: ScoreApiRow[];
    error?: string;
  };
  if (!response.ok) {
    statusEl!.textContent = payload.error ?? response.statusText;
    return;
  }
  rows = (payload.rows ?? []).map(toTableRow);
  renderTable();
  if (payload.status === "running") {
    statusEl!.textContent = "考核进行中";
    pollTimer = window.setTimeout(() => {
      void poll(id);
    }, 1000);
    return;
  }
  statusEl!.textContent = payload.status === "error"
    ? (payload.error ?? "考核失败")
    : "考核完成";
}

function toTableRow(row: ScoreApiRow): ScoreTableRow {
  return {
    symbol: row.symbol,
    timeframe: row.timeframe,
    range: formatScoreRange(row.from, row.to),
    functionId: row.functionLabel || row.functionId,
    winRate: row.winRate,
    expectancy: row.expectancy,
    avgPayoffRatio: row.avgPayoffRatio,
    ...(row.error !== undefined ? { error: row.error } : {}),
  };
}

function renderTable(): void {
  const metrics = selectedMetrics();
  const columns: { key: ScoreSortKey; label: string }[] = [
    ...DIMENSIONS,
    ...metrics.map((metric) => ({ key: metric, label: METRIC_LABELS[metric] })),
  ];
  if (rows.some((row) => row.error)) {
    columns.push({ key: "functionId", label: "错误" });
  }
  const visible = sortScoreRows(rows, sortKey, sortDirection);
  const header = document.createElement("tr");
  for (const column of columns) {
    if (column.label === "错误") {
      const cell = document.createElement("th");
      cell.textContent = "错误";
      header.append(cell);
      continue;
    }
    const cell = document.createElement("th");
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
    ...visible.map((row) => {
      const tr = document.createElement("tr");
      for (const column of columns) {
        const cell = document.createElement("td");
        cell.textContent = column.label === "错误"
          ? (row.error ?? "")
          : cellText(row, column.key);
        tr.append(cell);
      }
      return tr;
    }),
  );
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
