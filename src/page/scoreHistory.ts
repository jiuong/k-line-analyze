import type { ScoreTableRow } from "./scoreTable.js";

export const SCORE_HISTORY_STORAGE_KEY = "kline-score-history";
export const SCORE_HISTORY_LIMIT = 30;

export type ScoreHistoryEntry = {
  id: string;
  savedAt: string;
  rows: ScoreTableRow[];
};

/** Drop broken JSON and entries that have no usable rows. */
export function parseScoreHistory(raw: string | null): ScoreHistoryEntry[] {
  if (!raw) return [];
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(value)) return [];
  const entries: ScoreHistoryEntry[] = [];
  for (const item of value) {
    const entry = parseEntry(item);
    if (entry) entries.push(entry);
  }
  return entries.slice(-SCORE_HISTORY_LIMIT);
}

export function serializeScoreHistory(entries: readonly ScoreHistoryEntry[]): string {
  return JSON.stringify(entries);
}

/** Append one snapshot. The oldest entry drops after the limit. */
export function appendScoreHistory(
  entries: readonly ScoreHistoryEntry[],
  rows: readonly ScoreTableRow[],
  savedAt: string,
  id: string,
): ScoreHistoryEntry[] {
  const next = [
    ...entries,
    { id, savedAt, rows: rows.map(copyRow) },
  ];
  return next.slice(-SCORE_HISTORY_LIMIT);
}

export function deleteScoreHistory(
  entries: readonly ScoreHistoryEntry[],
  id: string,
): ScoreHistoryEntry[] {
  return entries.filter((entry) => entry.id !== id);
}

function parseEntry(value: unknown): ScoreHistoryEntry | undefined {
  if (!value || typeof value !== "object") return undefined;
  const record = value as { id?: unknown; savedAt?: unknown; rows?: unknown };
  if (typeof record.id !== "string" || record.id === "") return undefined;
  if (typeof record.savedAt !== "string" || record.savedAt === "") return undefined;
  if (!Array.isArray(record.rows)) return undefined;
  const rows: ScoreTableRow[] = [];
  for (const row of record.rows) {
    const parsed = parseRow(row);
    if (parsed) rows.push(parsed);
  }
  if (rows.length === 0) return undefined;
  return { id: record.id, savedAt: record.savedAt, rows };
}

function parseRow(value: unknown): ScoreTableRow | undefined {
  if (!value || typeof value !== "object") return undefined;
  const row = value as Partial<ScoreTableRow>;
  if (typeof row.symbol !== "string" || row.symbol === "") return undefined;
  if (typeof row.timeframe !== "string") return undefined;
  if (typeof row.range !== "string") return undefined;
  if (typeof row.functionId !== "string") return undefined;
  return {
    symbol: row.symbol,
    timeframe: row.timeframe,
    range: row.range,
    functionId: row.functionId,
    count: numberOrZero(row.count),
    wins: numberOrZero(row.wins),
    losses: numberOrZero(row.losses),
    open: numberOrZero(row.open),
    unfilled: numberOrZero(row.unfilled),
    winRate: numberOrNull(row.winRate),
    expectancy: numberOrNull(row.expectancy),
    avgPayoffRatio: numberOrNull(row.avgPayoffRatio),
    ...(typeof row.setup === "string" ? { setup: row.setup } : {}),
    ...(typeof row.error === "string" ? { error: row.error } : {}),
  };
}

function copyRow(row: ScoreTableRow): ScoreTableRow {
  return {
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
  };
}

function numberOrZero(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function numberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
