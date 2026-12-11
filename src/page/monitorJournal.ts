import type { TimeFrame } from "../types/bars.js";
import { isTimeFrame } from "../types/bars.js";
import {
  scoreTradeStats,
  summarizeTrades,
  tradeCashPnl,
  type SetupOutcome,
  type SetupReport,
  type SetupTrade,
  type TradeExit,
  type TradeSizeMark,
} from "../utils/setupMeasure.js";
export const MONITOR_BAR_COUNT = 500;
export const MONITOR_POLL_MS = 5_000;

export class MonitorJournalError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "MonitorJournalError";
    this.status = status;
  }
}

export type MonitorTradeRecord = {
  key: string;
  functionId: string;
  trade: SetupTrade;
};

export type MonitorJournalFile = {
  symbol: string;
  timeframe: TimeFrame;
  trades: MonitorTradeRecord[];
  deleted: string[];
};

export type MonitorRow = {
  key: string;
  measure: string;
  basis: string;
  direction: string;
  entry: number;
  stop: number;
  target: number;
  exit: string;
  status: string;
  section: "open" | "done";
};

const OUTCOMES: readonly SetupOutcome[] = ["win", "loss", "open", "unfilled"];

export function emptyMonitorJournal(
  symbol: string,
  timeframe: TimeFrame,
): MonitorJournalFile {
  return { symbol, timeframe, trades: [], deleted: [] };
}

export function monitorTradeKey(
  functionId: string,
  trade: { basis: string; signalTime: string; direction: string },
): string {
  return `${functionId}|${trade.basis}|${trade.signalTime}|${trade.direction}`;
}

/**
 * Refresh functions that this scan actually returned.
 * In-window rows for those functions follow the scan. Older rows and
 * functions left out of `reports` stay. Keys in `deleted` never return.
 */
export function mergeMonitorJournal(
  previous: MonitorJournalFile,
  reports: readonly SetupReport[],
  options: {
    enabledIds: readonly string[];
    windowStart?: string;
  },
): MonitorJournalFile {
  const deleted = new Set(previous.deleted);
  const enabled = new Set(options.enabledIds);
  const byKey = new Map<string, MonitorTradeRecord>();
  for (const row of previous.trades) {
    if (!deleted.has(row.key)) byKey.set(row.key, row);
  }

  const scanned = new Map<string, MonitorTradeRecord>();
  const scannedIds = new Set<string>();
  for (const report of reports) {
    if (!enabled.has(report.functionId)) continue;
    scannedIds.add(report.functionId);
    for (const trade of report.trades) {
      const key = monitorTradeKey(report.functionId, trade);
      if (deleted.has(key)) continue;
      scanned.set(key, { key, functionId: report.functionId, trade: copyTrade(trade) });
    }
  }

  if (options.windowStart !== undefined) {
    for (const [key, row] of byKey) {
      if (!scannedIds.has(row.functionId)) continue;
      if (row.trade.signalTime < options.windowStart) continue;
      if (!scanned.has(key)) byKey.delete(key);
    }
  }

  for (const [key, row] of scanned) byKey.set(key, row);

  return {
    symbol: previous.symbol,
    timeframe: previous.timeframe,
    trades: [...byKey.values()],
    deleted: [...deleted],
  };
}

export function deleteMonitorTrade(
  journal: MonitorJournalFile,
  key: string,
): MonitorJournalFile {
  return {
    symbol: journal.symbol,
    timeframe: journal.timeframe,
    trades: journal.trades.filter((row) => row.key !== key),
    deleted: journal.deleted.includes(key) ? journal.deleted : [...journal.deleted, key],
  };
}

/** Chart reports. Open trades extend to `lastClosedTime` without mutating the file. */
export function journalToReports(
  journal: MonitorJournalFile,
  lastClosedTime?: string,
): SetupReport[] {
  const grouped = new Map<string, SetupTrade[]>();
  for (const row of journal.trades) {
    const list = grouped.get(row.functionId) ?? [];
    list.push(extendOpenTrade(row.trade, lastClosedTime));
    grouped.set(row.functionId, list);
  }
  const reports: SetupReport[] = [];
  for (const [functionId, trades] of grouped) {
    const { stats, byBasis } = summarizeTrades(trades);
    reports.push({ functionId, trades, invalid: [], stats, byBasis });
  }
  return reports;
}

export type MonitorSummary = {
  count: number;
  /** `wins / (wins + losses)`. Null when nothing is closed. */
  winRate: number | null;
  /** Mean winner R / mean absolute loser R. Null when either side is missing. */
  payoffRatio: number | null;
  /** Sum of closed-trade cash PnL. Null when nothing is closed. */
  totalPnl: number | null;
};

/** Counts every journal row. Win rate, payoff, and total use closed trades only. */
export function monitorSummary(journal: MonitorJournalFile): MonitorSummary {
  const trades = journal.trades.map((row) => row.trade);
  const stats = scoreTradeStats(trades);
  let total = 0;
  let closed = false;
  for (const trade of trades) {
    const pnl = tradeCashPnl(trade);
    if (pnl === null) continue;
    total += pnl;
    closed = true;
  }
  return {
    count: stats.count,
    winRate: stats.winRate,
    payoffRatio: stats.avgPayoffRatio,
    totalPnl: closed ? total : null,
  };
}

export function monitorRows(journal: MonitorJournalFile): {
  open: MonitorRow[];
  done: MonitorRow[];
} {
  const open: MonitorRow[] = [];
  const done: MonitorRow[] = [];
  for (const row of journal.trades) {
    const view = toRow(row);
    if (view.section === "open") open.push(view);
    else done.push(view);
  }
  return { open, done };
}

export function parseMonitorBody(
  value: unknown,
  symbol: string,
  timeframe: TimeFrame,
): MonitorJournalFile {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new MonitorJournalError(400, "journal must be an object");
  }
  const record = value as { trades?: unknown; deleted?: unknown };
  if (!Array.isArray(record.trades) || !Array.isArray(record.deleted)) {
    throw new MonitorJournalError(400, "journal needs trades and deleted arrays");
  }
  const trades: MonitorTradeRecord[] = [];
  const seen = new Set<string>();
  for (const item of record.trades) {
    const row = parseRecord(item);
    if (seen.has(row.key)) {
      throw new MonitorJournalError(400, `duplicate trade ${row.key}`);
    }
    seen.add(row.key);
    trades.push(row);
  }
  const deleted: string[] = [];
  for (const key of record.deleted) {
    if (typeof key !== "string" || key === "") {
      throw new MonitorJournalError(400, "deleted keys must be strings");
    }
    if (!deleted.includes(key)) deleted.push(key);
  }
  return { symbol, timeframe, trades, deleted };
}

function parseRecord(value: unknown): MonitorTradeRecord {
  if (!value || typeof value !== "object") {
    throw new MonitorJournalError(400, "trade record must be an object");
  }
  const record = value as { functionId?: unknown; trade?: unknown };
  if (typeof record.functionId !== "string" || record.functionId === "") {
    throw new MonitorJournalError(400, "trade functionId is required");
  }
  const trade = parseTrade(record.trade);
  const key = monitorTradeKey(record.functionId, trade);
  return { key, functionId: record.functionId, trade };
}

function parseTrade(value: unknown): SetupTrade {
  if (!value || typeof value !== "object") {
    throw new MonitorJournalError(400, "trade must be an object");
  }
  const row = value as Partial<SetupTrade>;
  if (typeof row.basis !== "string" || row.basis === "") {
    throw new MonitorJournalError(400, "trade basis is required");
  }
  if (row.direction !== "up" && row.direction !== "down") {
    throw new MonitorJournalError(400, "trade direction must be up or down");
  }
  if (typeof row.signalTime !== "string" || row.signalTime === "") {
    throw new MonitorJournalError(400, "trade signalTime is required");
  }
  if (!isOutcome(row.outcome)) {
    throw new MonitorJournalError(400, "trade outcome is invalid");
  }
  const range = parseRange(row.range);
  const trade: SetupTrade = {
    basis: row.basis,
    direction: row.direction,
    signalTime: row.signalTime,
    signalPrice: finite(row.signalPrice, "signalPrice"),
    entry: finite(row.entry, "entry"),
    stop: finite(row.stop, "stop"),
    target: finite(row.target, "target"),
    risk: finite(row.risk, "risk"),
    reward: finite(row.reward, "reward"),
    rewardRisk: nullableNumber(row.rewardRisk, "rewardRisk"),
    maxRewardRisk: nullableNumber(row.maxRewardRisk, "maxRewardRisk"),
    outcome: row.outcome,
    range,
    revisions: [],
    sizeMarks: parseSizeMarks(row.sizeMarks),
    workingOrders: [],
    activeStop: finite(row.activeStop, "activeStop"),
    activeTarget: finite(row.activeTarget, "activeTarget"),
    remainingSize: finite(row.remainingSize, "remainingSize"),
  };
  const exit = parseExit(row.exit);
  if (exit) trade.exit = exit;
  if (row.targets !== undefined) trade.targets = parseTargets(row.targets);
  return trade;
}

function parseRange(value: unknown): { start: string; end?: string } {
  if (!value || typeof value !== "object") {
    throw new MonitorJournalError(400, "trade range is required");
  }
  const range = value as { start?: unknown; end?: unknown };
  if (typeof range.start !== "string" || range.start === "") {
    throw new MonitorJournalError(400, "trade range.start is required");
  }
  if (range.end === undefined) return { start: range.start };
  if (typeof range.end !== "string" || range.end === "") {
    throw new MonitorJournalError(400, "trade range.end must be a string");
  }
  return { start: range.start, end: range.end };
}

function parseSizeMarks(value: unknown): TradeSizeMark[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    throw new MonitorJournalError(400, "trade sizeMarks must be an array");
  }
  return value.map((item) => {
    if (!item || typeof item !== "object") {
      throw new MonitorJournalError(400, "trade size mark must be an object");
    }
    const mark = item as Partial<TradeSizeMark>;
    if (mark.kind !== "exit" && mark.kind !== "add") {
      throw new MonitorJournalError(400, "trade size mark kind is invalid");
    }
    if (typeof mark.time !== "string" || mark.time === "") {
      throw new MonitorJournalError(400, "trade size mark time is required");
    }
    return {
      time: mark.time,
      kind: mark.kind,
      price: finite(mark.price, "size mark price"),
      size: finite(mark.size, "size mark size"),
      remaining: finite(mark.remaining, "size mark remaining"),
      averageEntry: finite(mark.averageEntry, "size mark averageEntry"),
    };
  });
}

function parseExit(value: unknown): TradeExit | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object") {
    throw new MonitorJournalError(400, "trade exit must be an object");
  }
  const exit = value as { time?: unknown; price?: unknown };
  if (typeof exit.time !== "string" || exit.time === "") {
    throw new MonitorJournalError(400, "trade exit.time is required");
  }
  return { time: exit.time, price: finite(exit.price, "exit.price") };
}

function parseTargets(value: unknown): { name: string; price: number }[] {
  if (!Array.isArray(value)) {
    throw new MonitorJournalError(400, "trade targets must be an array");
  }
  return value.map((item) => {
    if (!item || typeof item !== "object") {
      throw new MonitorJournalError(400, "trade target must be an object");
    }
    const level = item as { name?: unknown; price?: unknown };
    if (typeof level.name !== "string" || level.name === "") {
      throw new MonitorJournalError(400, "trade target name is required");
    }
    return { name: level.name, price: finite(level.price, "target price") };
  });
}

function finite(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new MonitorJournalError(400, `trade ${name} must be a finite number`);
  }
  return value;
}

function nullableNumber(value: unknown, name: string): number | null {
  if (value === null) return null;
  return finite(value, name);
}

function isOutcome(value: unknown): value is SetupOutcome {
  return typeof value === "string" && (OUTCOMES as readonly string[]).includes(value);
}

function copyTrade(trade: SetupTrade): SetupTrade {
  const copy: SetupTrade = {
    basis: trade.basis,
    direction: trade.direction,
    signalTime: trade.signalTime,
    signalPrice: trade.signalPrice,
    entry: trade.entry,
    stop: trade.stop,
    target: trade.target,
    risk: trade.risk,
    reward: trade.reward,
    rewardRisk: trade.rewardRisk,
    maxRewardRisk: trade.maxRewardRisk,
    outcome: trade.outcome,
    range: { start: trade.range.start, ...(trade.range.end !== undefined ? { end: trade.range.end } : {}) },
    revisions: trade.revisions.map((mark) => ({ ...mark })),
    sizeMarks: trade.sizeMarks.map((mark) => ({ ...mark })),
    workingOrders: trade.workingOrders.map((order) => ({ ...order })),
    activeStop: trade.activeStop,
    activeTarget: trade.activeTarget,
    remainingSize: trade.remainingSize,
  };
  if (trade.exit) copy.exit = { ...trade.exit };
  if (trade.targets) copy.targets = trade.targets.map((level) => ({ ...level }));
  return copy;
}

function extendOpenTrade(trade: SetupTrade, lastClosedTime: string | undefined): SetupTrade {
  if (trade.outcome !== "open" || lastClosedTime === undefined) return trade;
  if (trade.range.end !== undefined && trade.range.end >= lastClosedTime) return trade;
  return { ...trade, range: { ...trade.range, end: lastClosedTime } };
}

function toRow(row: MonitorTradeRecord): MonitorRow {
  const { trade } = row;
  const done = trade.outcome === "win" || trade.outcome === "loss";
  return {
    key: row.key,
    measure: row.functionId,
    basis: trade.basis,
    direction: trade.direction === "up" ? "多" : "空",
    entry: trade.entry,
    stop: trade.activeStop,
    target: trade.activeTarget,
    exit: trade.exit ? String(trade.exit.price) : "",
    status: statusLabel(trade.outcome),
    section: done ? "done" : "open",
  };
}

function statusLabel(outcome: SetupOutcome): string {
  if (outcome === "open") return "持仓";
  if (outcome === "unfilled") return "未成交";
  if (outcome === "win") return "止盈";
  return "止损";
}

export function assertMonitorName(symbol: string, timeframe: string): TimeFrame {
  if (!/^[A-Za-z0-9._-]{1,32}$/.test(symbol)) {
    throw new MonitorJournalError(400, "symbol is invalid");
  }
  if (!isTimeFrame(timeframe)) {
    throw new MonitorJournalError(400, "timeframe is invalid");
  }
  return timeframe;
}
