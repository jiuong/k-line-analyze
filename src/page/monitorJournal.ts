import type { ReviewRunOptions } from "./reviewModel.js";
import type { ScoreJudgeId } from "../strategy/scoreCatalog.js";
import type { Bar, TimeFrame } from "../types/bars.js";
import { isTimeFrame } from "../types/bars.js";
import { lotsForRisk, maxOpenLots, type SymbolContract } from "./symbolSpec.js";
import { toEast8TimeString, toTimeString } from "../utils/time.js";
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
import { asPending, decideEntry, waitReached, withFillPrice, type ConfirmQuote } from "./confirmEntry.js";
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
  /** Judges in force when this trade was accepted. Omitted on older journals. */
  judges?: readonly ScoreJudgeId[];
  /** Review options in force when this trade was accepted. */
  options?: ReviewRunOptions;
  /**
   * Frozen at fill. With `quotePerPoint`, this is standard lots.
   * Without it, this is account currency per 1.0 price move.
   */
  positionSize?: number;
  /** Account currency per 1.0 price move, per 1 lot. Absent on older rows. */
  quotePerPoint?: number;
  /** Closed cash PnL from MT5 deals. Live sessions prefer this over the scan. */
  brokerPnl?: number;
  /** Bar time when this signal was first confirmed. Absent on older rows. */
  confirmedAt?: string;
  /** `wait` until the planned entry is reached. `market` filled at the confirmation price. `missed` will not fill. */
  entryGate?: "wait" | "market" | "missed";
  /** Earlier MT5 comments kept after a pullback rewrite. Absent on older rows. */
  liveComments?: string[];
};

export type MonitorEpoch = {
  from: string;
  measureIds: string[];
  options: ReviewRunOptions;
};

export type MonitorEvent =
  | {
      kind: "entry";
      time: string;
      key: string;
      functionId: string;
      judges: ScoreJudgeId[];
      positionSize: number;
    }
  | {
      kind: "exit";
      time: string;
      key: string;
      functionId: string;
      judges: ScoreJudgeId[];
      outcome: "win" | "loss";
      cashPnl: number;
    }
  | {
      kind: "judges";
      time: string;
      fromBar: string;
      judges: ScoreJudgeId[];
    };

export type MonitorSessionFile = {
  id: string;
  /** Display name. Older files omit it and are read back as the id. */
  name: string;
  startedAt: string;
  symbol: string;
  timeframe: TimeFrame;
  startingCapital: number;
  /** Fraction of equity risked on the initial stop. `0.01` is 1%. */
  maxRiskRatio: number;
  /**
   * Fraction of equity that concurrent open lots may use as margin.
   * One standard lot counts as 1000. Absent on older sessions.
   */
  maxMarginRatio?: number;
  /** Lot spec frozen at start. Absent on older sessions, which keep unit sizing. */
  contract?: SymbolContract;
  /** True when this session sends orders to MT5. Absent on older sessions. */
  live?: boolean;
  /** Latest account equity while a live session is running. */
  liveEquity?: number;
  detectFrom: string;
  /**
   * Signal keys already considered. Absent on a session started before this field;
   * the next scan records the keys then visible and does not open them.
   */
  seenSignals?: string[];
  epochs: MonitorEpoch[];
  trades: MonitorTradeRecord[];
  events: MonitorEvent[];
  deleted: string[];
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
  /** Standard lots, including adds. Null when the row has no lot size. */
  lots: number | null;
  entry: number;
  stop: number;
  target: number;
  exit: string;
  status: string;
  /** Cash PnL of a closed trade. Null while the trade is open or unfilled. */
  pnl: number | null;
  judges: string;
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
 * The entry bar just closed without a fill, and the same H/L pullback is still
 * armed on the next bar. Keep that one pending row instead of opening another.
 */
export function isContinuingArmedPullback(
  row: {
    functionId: string;
    entryGate?: "wait" | "market" | "missed";
    trade: { basis: string; signalTime: string; direction: string; outcome: string };
  },
  setup: { functionId: string; trade: { basis: string; signalTime: string; direction: string } },
  lastClosed: string,
): boolean {
  if (row.trade.outcome !== "unfilled") return false;
  if (row.entryGate === "missed" || row.entryGate === "market") return false;
  return (
    row.functionId === setup.functionId &&
    row.trade.basis === setup.trade.basis &&
    row.trade.direction === setup.trade.direction &&
    row.trade.signalTime === lastClosed &&
    setup.trade.signalTime > lastClosed
  );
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

/** Chart reports. Unfilled pending orders stay off the chart. Open trades extend to `lastClosedTime` without mutating the file. */
export function journalToReports(
  journal: MonitorJournalFile,
  lastClosedTime?: string,
): SetupReport[] {
  const grouped = new Map<string, SetupTrade[]>();
  for (const row of journal.trades) {
    if (row.trade.outcome === "unfilled") continue;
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

/** Counts filled rows (`open` / `win` / `loss`). Win rate, payoff, and total use closed trades only. */
export function monitorSummary(journal: MonitorJournalFile): MonitorSummary {
  const filled = journal.trades.filter((row) => row.trade.outcome !== "unfilled");
  const stats = scoreTradeStats(filled.map((row) => row.trade));
  let total = 0;
  let closed = false;
  for (const row of filled) {
    const pnl = monitorCashPnl(row);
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
    if (row.trade.outcome === "unfilled") continue;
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

export function copySetupTrade(trade: SetupTrade): SetupTrade {
  return copyTrade(trade);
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
    lots: standardLots(row),
    entry: trade.entry,
    stop: trade.activeStop,
    target: trade.activeTarget,
    exit: trade.exit ? String(trade.exit.price) : "",
    status: statusLabel(trade.outcome),
    pnl: monitorCashPnl(row),
    judges: judgeLabel(row.judges),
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

/** Unit-scan cash PnL, scaled by the frozen position size when the session set one. */
export function monitorCashPnl(row: MonitorTradeRecord): number | null {
  if (row.brokerPnl !== undefined && Number.isFinite(row.brokerPnl)) return row.brokerPnl;
  const unit = tradeCashPnl(row.trade);
  if (unit === null) return null;
  if (row.positionSize === undefined) return unit;
  if (row.quotePerPoint !== undefined) return unit * row.positionSize * row.quotePerPoint;
  return unit * row.positionSize;
}

/**
 * Size so a full hit of the initial stop loses `equity * maxRiskRatio`.
 * Null when equity, the ratio, or the price risk cannot fund a position.
 */
export function positionSizeForRisk(
  equity: number,
  maxRiskRatio: number,
  priceRisk: number,
): number | null {
  if (!(equity > 0) || !(maxRiskRatio > 0) || !(priceRisk > 0)) return null;
  return (equity * maxRiskRatio) / priceRisk;
}

/** Starting capital plus cash PnL of trades that have already closed. */
export function sessionEquity(session: MonitorSessionFile): number {
  if (session.live === true && session.liveEquity !== undefined && Number.isFinite(session.liveEquity)) {
    return session.liveEquity;
  }
  let equity = session.startingCapital;
  for (const row of session.trades) {
    const pnl = monitorCashPnl(row);
    if (pnl === null) continue;
    equity += pnl;
  }
  return equity;
}

/** East-8 wall time to the minute, for the overview and the chart label. */
export function formatSessionStart(startedAt: string): string {
  const east = toEast8TimeString(startedAt);
  return `${east.slice(0, 10)} ${east.slice(11, 16)}`;
}

export function assertSessionId(value: unknown): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9-]{1,64}$/.test(value)) {
    throw new MonitorJournalError(400, "session id is invalid");
  }
  return value;
}

/** Trimmed display name, 1–32 characters, no control characters. */
export function assertSessionName(value: unknown): string {
  if (typeof value !== "string") {
    throw new MonitorJournalError(400, "session name must be 1 to 32 characters");
  }
  const name = value.trim();
  const length = [...name].length;
  if (length < 1 || length > 32 || /[\u0000-\u001f]/.test(name)) {
    throw new MonitorJournalError(400, "session name must be 1 to 32 characters");
  }
  return name;
}

export function createMonitorSession(input: {
  id: string;
  name: string;
  startedAt: string;
  symbol: string;
  timeframe: TimeFrame;
  startingCapital: number;
  maxRiskRatio: number;
  maxMarginRatio?: number;
  contract?: SymbolContract;
  live?: boolean;
  detectFrom: string;
  measureIds: readonly string[];
  options: ReviewRunOptions;
}): MonitorSessionFile {
  return {
    id: assertSessionId(input.id),
    name: assertSessionName(input.name),
    startedAt: input.startedAt,
    symbol: input.symbol,
    timeframe: input.timeframe,
    startingCapital: input.startingCapital,
    maxRiskRatio: input.maxRiskRatio,
    ...(input.maxMarginRatio !== undefined ? { maxMarginRatio: input.maxMarginRatio } : {}),
    ...(input.contract !== undefined ? { contract: { ...input.contract } } : {}),
    ...(input.live ? { live: true } : {}),
    detectFrom: input.detectFrom,
    epochs: [
      {
        from: input.detectFrom,
        measureIds: [...input.measureIds],
        options: copyOptions(input.options),
      },
    ],
    trades: [],
    seenSignals: [],
    events: [],
    deleted: [],
  };
}

/**
 * Record an options change. The same measures and options keep the existing
 * epoch, so a later bar does not move its start. The same bar keeps one epoch,
 * and repeated edits before that bar closes leave only the latest judges.
 */
export function pushMonitorEpoch(
  session: MonitorSessionFile,
  fromBar: string,
  measureIds: readonly string[],
  options: ReviewRunOptions,
  at: string,
): MonitorSessionFile {
  const epoch: MonitorEpoch = {
    from: fromBar,
    measureIds: [...measureIds],
    options: copyOptions(options),
  };
  const last = session.epochs[session.epochs.length - 1];
  if (last !== undefined && epochSame(last, epoch)) return keepEpochStart(session);
  const epochs = session.epochs.map((item) => ({
    ...item,
    measureIds: [...item.measureIds],
    options: copyOptions(item.options),
  }));
  let events = session.events.map((event) => ({ ...event }));
  if (last !== undefined && last.from === fromBar) {
    epochs[epochs.length - 1] = epoch;
    events = events.filter((event) => !(event.kind === "judges" && event.fromBar === fromBar));
  } else {
    epochs.push(epoch);
  }
  events.push({
    kind: "judges",
    time: at,
    fromBar,
    judges: [...(options.judges ?? [])],
  });
  return { ...session, epochs, events };
}

export type MonitorScanBatch = {
  measureIds: readonly string[];
  options: ReviewRunOptions;
  reports: readonly SetupReport[];
};

/**
 * Accept new signals from the current epoch only. Open trades advance on the
 * review that used the options they were accepted with. Closed trades stay.
 */
export function applyMonitorScans(
  session: MonitorSessionFile,
  input: {
    currentFrom: string;
    current: MonitorScanBatch;
    frozen: readonly MonitorScanBatch[];
    /** When set, a new signal fills only from the price available at confirmation. */
    confirm?: ConfirmQuote;
  },
): MonitorSessionFile {
  const deleted = new Set(session.deleted);
  const trades = session.trades.map(copyRecord);
  const events = session.events.map((event) => ({ ...event }));
  let equity = sessionEquity(session);

  for (let index = 0; index < trades.length; index += 1) {
    const previous = trades[index]!;
    if (previous.trade.outcome === "win" || previous.trade.outcome === "loss") continue;
    if (input.confirm && previous.entryGate === "missed") continue;
    if (input.confirm && previous.entryGate === "wait") {
      const advanced = advanceWait(previous, input.confirm, session, equity, trades);
      if (advanced === undefined) continue;
      trades[index] = advanced.row;
      events.push(...advanced.events);
      equity += advanced.equityDelta;
      continue;
    }
    const next = scanTrade(previous, input.current, input.frozen);
    if (next === undefined) continue;
    const held = input.confirm && previous.entryGate === "market" ? keepMarketFill(previous, next) : next;
    const updated = adoptScan(previous, held, session, equity, trades);
    if (updated === undefined) continue;
    trades[index] = updated.row;
    events.push(...updated.events);
    equity += updated.equityDelta;
  }

  const known = new Set(trades.map((row) => row.key));
  const seen = new Set(session.seenSignals ?? []);
  const seeding = input.confirm !== undefined && session.seenSignals === undefined;
  const fresh: { functionId: string; trade: SetupTrade }[] = [];
  const visible: string[] = [];
  for (const report of input.current.reports) {
    if (!input.current.measureIds.includes(report.functionId)) continue;
    for (const trade of report.trades) {
      const key = monitorTradeKey(report.functionId, trade);
      visible.push(key);
      if (seeding || deleted.has(key) || known.has(key) || seen.has(key)) continue;
      if (trade.signalTime < session.detectFrom || trade.signalTime < input.currentFrom) continue;
      known.add(key);
      fresh.push({ functionId: report.functionId, trade });
    }
  }
  fresh.sort((left, right) => left.trade.signalTime.localeCompare(right.trade.signalTime));
  for (const item of fresh) {
    const prepared = input.confirm ? prepareConfirmed(item.trade, input.confirm) : { trade: item.trade };
    if (prepared === undefined) {
      known.delete(monitorTradeKey(item.functionId, item.trade));
      continue;
    }
    const accepted = acceptTrade(item.functionId, prepared.trade, input.current.options, session, equity, trades);
    if (accepted === undefined) {
      known.delete(monitorTradeKey(item.functionId, item.trade));
      continue;
    }
    if (prepared.entryGate !== undefined) {
      accepted.row.confirmedAt = input.confirm?.at;
      accepted.row.entryGate = prepared.entryGate;
    }
    trades.push(accepted.row);
    events.push(...accepted.events);
    equity += accepted.equityDelta;
  }

  return {
    ...session,
    trades,
    events,
    deleted: [...deleted],
    ...(input.confirm ? { seenSignals: [...new Set([...(session.seenSignals ?? []), ...visible])] } : {}),
  };
}

/** Record armed setups that price has not reached yet. Already-through setups are skipped. */
export function acceptArmedPaper(
  session: MonitorSessionFile,
  armed: readonly { functionId: string; trade: SetupTrade }[],
  forming: Bar | undefined,
  at: string,
): MonitorSessionFile {
  const known = new Set(session.trades.map((row) => row.key));
  const deleted = new Set(session.deleted);
  const trades = session.trades.map(copyRecord);
  const events = session.events.map((event) => ({ ...event }));
  const epoch = session.epochs[session.epochs.length - 1];
  let equity = sessionEquity(session);
  for (const setup of armed) {
    const key = monitorTradeKey(setup.functionId, setup.trade);
    if (deleted.has(key) || known.has(key)) continue;
    const continued = trades.findIndex((row) => isContinuingArmedPullback(row, setup, at));
    if (continued >= 0) {
      const previous = trades[continued]!;
      known.delete(previous.key);
      trades[continued] = {
        ...previous,
        key,
        confirmedAt: at,
        entryGate: "wait",
        trade: asPending(copyTrade(setup.trade)),
      };
      known.add(key);
      continue;
    }
    if (forming && (setup.trade.direction === "up" ? forming.high >= setup.trade.entry : forming.low <= setup.trade.entry)) {
      continue;
    }
    const accepted = acceptTrade(
      setup.functionId,
      asPending(copyTrade(setup.trade)),
      epoch?.options ?? {},
      session,
      equity,
      trades,
    );
    if (!accepted) continue;
    accepted.row.confirmedAt = at;
    accepted.row.entryGate = "wait";
    trades.push(accepted.row);
    events.push(...accepted.events);
    known.add(key);
  }
  return { ...session, trades, events };
}

/** Fill a waiting paper trade at the planned entry as soon as the forming bar reaches it. */
export function fillPaperTouches(
  session: MonitorSessionFile,
  forming: Bar | undefined,
): MonitorSessionFile {
  if (!forming) return session;
  const trades = session.trades.map(copyRecord);
  const events = session.events.map((event) => ({ ...event }));
  let equity = sessionEquity(session);
  for (let index = 0; index < trades.length; index += 1) {
    const previous = trades[index]!;
    if (previous.entryGate !== "wait" || previous.trade.outcome !== "unfilled") continue;
    if (toTimeString(forming.time) !== previous.trade.signalTime) continue;
    const hit = previous.trade.direction === "up" ? forming.high >= previous.trade.entry : forming.low <= previous.trade.entry;
    const stopped = previous.trade.direction === "up" ? forming.low <= previous.trade.stop : forming.high >= previous.trade.stop;
    if (!hit || stopped) continue;
    const filled = withFillPrice(copyTrade(previous.trade), previous.trade.entry);
    const updated = adoptScan(previous, filled, session, equity, trades);
    if (!updated) continue;
    trades[index] = { ...updated.row, entryGate: "market", confirmedAt: previous.confirmedAt };
    events.push(...updated.events);
    equity += updated.equityDelta;
  }
  return { ...session, trades, events };
}

export function deleteSessionTrade(
  session: MonitorSessionFile,
  key: string,
): MonitorSessionFile {
  return {
    ...session,
    trades: session.trades.filter((row) => row.key !== key),
    deleted: session.deleted.includes(key) ? [...session.deleted] : [...session.deleted, key],
  };
}

export function sessionToJournal(session: MonitorSessionFile): MonitorJournalFile {
  return {
    symbol: session.symbol,
    timeframe: session.timeframe,
    trades: session.trades.map(copyRecord),
    deleted: [...session.deleted],
  };
}

function readSessionName(value: unknown, id: string): string {
  if (typeof value !== "string" || value.trim() === "") return id;
  return assertSessionName(value);
}

export function parseMonitorSessionFile(value: unknown): MonitorSessionFile {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new MonitorJournalError(400, "session must be an object");
  }
  const row = value as Partial<MonitorSessionFile>;
  const id = assertSessionId(row.id);
  if (typeof row.startedAt !== "string" || row.startedAt === "") {
    throw new MonitorJournalError(400, "session startedAt is required");
  }
  if (typeof row.symbol !== "string") {
    throw new MonitorJournalError(400, "session symbol is required");
  }
  const timeframe = assertMonitorName(row.symbol, typeof row.timeframe === "string" ? row.timeframe : "");
  const startingCapital = positiveFinite(row.startingCapital, "startingCapital");
  const maxRiskRatio = row.maxRiskRatio;
  if (typeof maxRiskRatio !== "number" || !Number.isFinite(maxRiskRatio) || maxRiskRatio <= 0 || maxRiskRatio > 1) {
    throw new MonitorJournalError(400, "maxRiskRatio must be greater than 0 and at most 1");
  }
  const maxMarginRatio = readMarginRatio(row.maxMarginRatio);
  const contract = parseContract(row.contract);
  if (typeof row.detectFrom !== "string" || row.detectFrom === "") {
    throw new MonitorJournalError(400, "session detectFrom is required");
  }
  if (!Array.isArray(row.epochs) || row.epochs.length === 0) {
    throw new MonitorJournalError(400, "session needs epochs");
  }
  if (!Array.isArray(row.trades) || !Array.isArray(row.events) || !Array.isArray(row.deleted)) {
    throw new MonitorJournalError(400, "session needs trades, events, and deleted arrays");
  }
  return {
    id,
    name: readSessionName(row.name, id),
    startedAt: row.startedAt,
    symbol: row.symbol,
    timeframe,
    startingCapital,
    maxRiskRatio,
    ...(maxMarginRatio !== undefined ? { maxMarginRatio } : {}),
    ...(contract !== undefined ? { contract } : {}),
    ...(row.live === true ? { live: true } : {}),
    ...(typeof row.liveEquity === "number" && Number.isFinite(row.liveEquity) ? { liveEquity: row.liveEquity } : {}),
    ...(Array.isArray(row.seenSignals)
      ? { seenSignals: row.seenSignals.filter((key): key is string => typeof key === "string") }
      : {}),
    detectFrom: row.detectFrom,
    epochs: row.epochs.map(parseEpoch),
    trades: row.trades.map(parseSessionTrade),
    events: row.events.map(parseEvent),
    deleted: parseDeleted(row.deleted),
  };
}

function prepareConfirmed(
  trade: SetupTrade,
  confirm: ConfirmQuote,
): { trade: SetupTrade; entryGate: "wait" | "market" } | undefined {
  const decision = decideEntry(trade, confirm);
  if (decision.kind === "skip") return undefined;
  if (decision.kind === "wait") return { trade: asPending(copyTrade(trade)), entryGate: "wait" };
  return { trade: withFillPrice(copyTrade(trade), decision.price), entryGate: "market" };
}

function advanceWait(
  previous: MonitorTradeRecord,
  confirm: ConfirmQuote,
  session: MonitorSessionFile,
  equity: number,
  openRows: readonly MonitorTradeRecord[],
): { row: MonitorTradeRecord; events: MonitorEvent[]; equityDelta: number } | undefined {
  const state = waitReached(previous.trade, confirm, previous.confirmedAt ?? confirm.at);
  if (state === "wait") return undefined;
  if (state === "miss") {
    return {
      row: { ...copyRecord(previous), entryGate: "missed", trade: asPending(previous.trade) },
      events: [],
      equityDelta: 0,
    };
  }
  const filled = withFillPrice(copyTrade(previous.trade), previous.trade.entry);
  const updated = adoptScan(previous, filled, session, equity, openRows);
  if (updated === undefined) return undefined;
  return { ...updated, row: { ...updated.row, entryGate: "market", confirmedAt: previous.confirmedAt } };
}

function keepMarketFill(previous: MonitorTradeRecord, next: SetupTrade): SetupTrade {
  if (next.outcome === "unfilled") return copyTrade(previous.trade);
  const kept = withFillPrice(copyTrade(next), previous.trade.entry);
  kept.outcome = next.outcome;
  kept.remainingSize = next.remainingSize;
  kept.maxRewardRisk = next.maxRewardRisk;
  if (next.exit !== undefined) kept.exit = { ...next.exit };
  return kept;
}

function acceptTrade(
  functionId: string,
  trade: SetupTrade,
  options: ReviewRunOptions,
  session: MonitorSessionFile,
  equity: number,
  openRows: readonly MonitorTradeRecord[],
): { row: MonitorTradeRecord; events: MonitorEvent[]; equityDelta: number } | undefined {
  const filled = trade.outcome !== "unfilled";
  const sized = filled ? sizeFilled(session, trade, equity, openRows) : undefined;
  if (filled && sized === null) return undefined;
  const row = recordFromScan(functionId, trade, options, sized ?? undefined);
  return finishRecord(undefined, row);
}

function adoptScan(
  previous: MonitorTradeRecord,
  trade: SetupTrade,
  session: MonitorSessionFile,
  equity: number,
  openRows: readonly MonitorTradeRecord[],
): { row: MonitorTradeRecord; events: MonitorEvent[]; equityDelta: number } | undefined {
  const filled = trade.outcome !== "unfilled";
  let sized: { positionSize: number; quotePerPoint?: number } | undefined;
  if (filled && previous.positionSize === undefined) {
    const next = sizeFilled(session, trade, equity, openRows);
    if (next === null) return undefined;
    sized = next;
  } else if (previous.positionSize !== undefined) {
    sized = {
      positionSize: previous.positionSize,
      ...(previous.quotePerPoint !== undefined ? { quotePerPoint: previous.quotePerPoint } : {}),
    };
  }
  const row: MonitorTradeRecord = {
    ...previous,
    trade: copyTrade(trade),
    ...(sized !== undefined ? { positionSize: sized.positionSize } : {}),
    ...(sized?.quotePerPoint !== undefined ? { quotePerPoint: sized.quotePerPoint } : {}),
  };
  return finishRecord(previous, row);
}

function sizeFilled(
  session: MonitorSessionFile,
  trade: SetupTrade,
  equity: number,
  openRows: readonly MonitorTradeRecord[],
): { positionSize: number; quotePerPoint?: number } | null {
  if (session.contract) {
    const room = lotRoom(session, equity, openRows);
    if (room === null) return null;
    const sized = lotsForRisk({
      equity,
      maxRiskRatio: session.maxRiskRatio,
      priceRisk: trade.risk,
      entry: trade.entry,
      symbol: session.symbol,
      contract: session.contract,
      openUnits: sizingUnits(trade),
      ...(room !== undefined ? { lotRoom: room } : {}),
      ...(session.live && session.contract.lotStep !== undefined ? { lotStep: session.contract.lotStep } : {}),
    });
    if (sized === null) return null;
    return { positionSize: sized.lots, quotePerPoint: sized.quotePerPoint };
  }
  const sized = positionSizeForRisk(equity, session.maxRiskRatio, trade.risk);
  if (sized === null) return null;
  return { positionSize: sized };
}

/** Remaining standard lots, or null when none are left. Undefined when the session has no margin cap. */
function lotRoom(
  session: MonitorSessionFile,
  equity: number,
  openRows: readonly MonitorTradeRecord[],
): number | null | undefined {
  if (session.maxMarginRatio === undefined) return undefined;
  const cap = maxOpenLots(equity, session.maxMarginRatio);
  if (cap === null) return null;
  const room = Math.round((cap - occupiedLots(openRows)) * 1e8) / 1e8;
  return room > 0 ? room : null;
}

function occupiedLots(rows: readonly MonitorTradeRecord[]): number {
  let lots = 0;
  for (const row of rows) {
    if (row.trade.outcome !== "open" || row.positionSize === undefined || row.quotePerPoint === undefined) continue;
    if (!(row.trade.remainingSize > 0)) continue;
    lots += row.positionSize * row.trade.remainingSize;
  }
  return Math.round(lots * 1e8) / 1e8;
}

/** Units whose price PnL is already inside the scan, so lot size stays inside the room. */
function sizingUnits(trade: SetupTrade): number {
  if (trade.outcome === "open") return trade.remainingSize > 0 ? trade.remainingSize : 1;
  return tradedUnits(trade);
}

function tradedUnits(trade: SetupTrade): number {
  let units = 1;
  for (const mark of trade.sizeMarks) {
    if (mark.kind === "add" && mark.size > 0) units += mark.size;
  }
  return units;
}

function standardLots(row: MonitorTradeRecord): number | null {
  if (row.positionSize === undefined || row.quotePerPoint === undefined || !(row.positionSize > 0)) return null;
  return row.positionSize * tradedUnits(row.trade);
}

function readMarginRatio(value: unknown): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0 || value > 1) {
    throw new MonitorJournalError(400, "maxMarginRatio must be greater than 0 and at most 1");
  }
  return value;
}

function finishRecord(
  previous: MonitorTradeRecord | undefined,
  row: MonitorTradeRecord,
): { row: MonitorTradeRecord; events: MonitorEvent[]; equityDelta: number } {
  const events: MonitorEvent[] = [];
  const wasFilled = previous !== undefined && previous.trade.outcome !== "unfilled";
  const filled = row.trade.outcome !== "unfilled";
  if (filled && !wasFilled && row.positionSize !== undefined) {
    events.push({
      kind: "entry",
      time: row.trade.signalTime,
      key: row.key,
      functionId: row.functionId,
      judges: [...(row.judges ?? [])],
      positionSize: row.positionSize,
    });
  }
  const wasClosed = previous?.trade.outcome === "win" || previous?.trade.outcome === "loss";
  const closed = row.trade.outcome === "win" || row.trade.outcome === "loss";
  let equityDelta = 0;
  if (closed && !wasClosed) {
    const cash = monitorCashPnl(row);
    if (cash !== null && (row.trade.outcome === "win" || row.trade.outcome === "loss")) {
      equityDelta = cash;
      events.push({
        kind: "exit",
        time: row.trade.exit?.time ?? row.trade.signalTime,
        key: row.key,
        functionId: row.functionId,
        judges: [...(row.judges ?? [])],
        outcome: row.trade.outcome,
        cashPnl: cash,
      });
    }
  }
  return { row, events, equityDelta };
}

function recordFromScan(
  functionId: string,
  trade: SetupTrade,
  options: ReviewRunOptions,
  sized: { positionSize: number; quotePerPoint?: number } | undefined,
): MonitorTradeRecord {
  const copied = copyOptions(options);
  return {
    key: monitorTradeKey(functionId, trade),
    functionId,
    judges: [...(copied.judges ?? [])],
    options: copied,
    ...(sized !== undefined ? { positionSize: sized.positionSize } : {}),
    ...(sized?.quotePerPoint !== undefined ? { quotePerPoint: sized.quotePerPoint } : {}),
    trade: copyTrade(trade),
  };
}

function scanTrade(
  row: MonitorTradeRecord,
  current: MonitorScanBatch,
  frozen: readonly MonitorScanBatch[],
): SetupTrade | undefined {
  const options = row.options ?? {};
  const usesCurrent = optionsEqual(options, current.options) && current.measureIds.includes(row.functionId);
  const batch = usesCurrent
    ? current
    : frozen.find((item) => optionsEqual(item.options, options) && item.measureIds.includes(row.functionId));
  if (batch === undefined) return undefined;
  for (const report of batch.reports) {
    if (report.functionId !== row.functionId) continue;
    for (const trade of report.trades) {
      if (monitorTradeKey(report.functionId, trade) === row.key) return trade;
    }
  }
  return undefined;
}

function copyRecord(row: MonitorTradeRecord): MonitorTradeRecord {
  return {
    key: row.key,
    functionId: row.functionId,
    trade: copyTrade(row.trade),
    ...(row.judges !== undefined ? { judges: [...row.judges] } : {}),
    ...(row.options !== undefined ? { options: copyOptions(row.options) } : {}),
    ...(row.positionSize !== undefined ? { positionSize: row.positionSize } : {}),
    ...(row.quotePerPoint !== undefined ? { quotePerPoint: row.quotePerPoint } : {}),
    ...(row.brokerPnl !== undefined ? { brokerPnl: row.brokerPnl } : {}),
    ...(row.confirmedAt !== undefined ? { confirmedAt: row.confirmedAt } : {}),
    ...(row.entryGate !== undefined ? { entryGate: row.entryGate } : {}),
    ...(row.liveComments !== undefined ? { liveComments: [...row.liveComments] } : {}),
  };
}

function copyOptions(options: ReviewRunOptions): ReviewRunOptions {
  return {
    ...(options.entryCount !== undefined ? { entryCount: options.entryCount } : {}),
    ...(options.judges !== undefined ? { judges: [...options.judges] } : {}),
    ...(options.targets !== undefined ? { targets: { ...options.targets } } : {}),
  };
}

function optionsEqual(left: ReviewRunOptions, right: ReviewRunOptions): boolean {
  return JSON.stringify(copyOptions(left)) === JSON.stringify(copyOptions(right));
}

/** Drop later copies of the same options so the start stays on the first of that run. */
function keepEpochStart(session: MonitorSessionFile): MonitorSessionFile {
  const epochs = session.epochs;
  const last = epochs[epochs.length - 1];
  if (last === undefined) return session;
  let start = epochs.length - 1;
  while (start > 0 && epochSame(epochs[start - 1]!, last)) start -= 1;
  if (start === epochs.length - 1) return session;
  const kept = epochs.slice(0, start + 1).map((item) => ({
    ...item,
    measureIds: [...item.measureIds],
    options: copyOptions(item.options),
  }));
  const froms = new Set(kept.map((item) => item.from));
  return {
    ...session,
    epochs: kept,
    events: session.events
      .filter((event) => event.kind !== "judges" || froms.has(event.fromBar))
      .map((event) => ({ ...event })),
  };
}

function epochSame(left: MonitorEpoch, right: MonitorEpoch): boolean {
  return (
    JSON.stringify(left.measureIds) === JSON.stringify(right.measureIds) &&
    optionsEqual(left.options, right.options)
  );
}

function judgeLabel(judges: readonly ScoreJudgeId[] | undefined): string {
  if (judges === undefined || judges.length === 0) return "无";
  return judges.join(" ");
}

function positiveFinite(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || !(value > 0)) {
    throw new MonitorJournalError(400, `${name} must be a finite number greater than 0`);
  }
  return value;
}

function parseEpoch(value: unknown): MonitorEpoch {
  if (!value || typeof value !== "object") {
    throw new MonitorJournalError(400, "epoch must be an object");
  }
  const epoch = value as { from?: unknown; measureIds?: unknown; options?: unknown };
  if (typeof epoch.from !== "string" || epoch.from === "") {
    throw new MonitorJournalError(400, "epoch from is required");
  }
  if (!Array.isArray(epoch.measureIds)) {
    throw new MonitorJournalError(400, "epoch measureIds must be a list");
  }
  const measureIds = epoch.measureIds.filter((id): id is string => typeof id === "string" && id !== "");
  return { from: epoch.from, measureIds, options: parseOptions(epoch.options) };
}

function parseOptions(value: unknown): ReviewRunOptions {
  if (value === undefined) return {};
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new MonitorJournalError(400, "epoch options must be an object");
  }
  const row = value as ReviewRunOptions;
  const options: ReviewRunOptions = {};
  if (row.entryCount !== undefined) {
    if (typeof row.entryCount !== "number" || !Number.isInteger(row.entryCount) || row.entryCount < 1) {
      throw new MonitorJournalError(400, "entryCount must be an integer >= 1");
    }
    options.entryCount = row.entryCount;
  }
  if (row.judges !== undefined) {
    if (!Array.isArray(row.judges)) throw new MonitorJournalError(400, "judges must be a list");
    options.judges = row.judges.filter((id): id is ScoreJudgeId => typeof id === "string");
  }
  if (row.targets !== undefined) {
    if (!row.targets || typeof row.targets !== "object") {
      throw new MonitorJournalError(400, "targets must be an object");
    }
    options.targets = { ...row.targets };
  }
  return options;
}

function parseSessionTrade(value: unknown): MonitorTradeRecord {
  const record = parseRecord(value);
  if (!value || typeof value !== "object") return record;
  const row = value as {
    judges?: unknown;
    options?: unknown;
    positionSize?: unknown;
    quotePerPoint?: unknown;
    brokerPnl?: unknown;
    confirmedAt?: unknown;
    entryGate?: unknown;
  };
  if (Array.isArray(row.judges)) {
    record.judges = row.judges.filter((id): id is ScoreJudgeId => typeof id === "string");
  }
  if (row.options !== undefined) record.options = parseOptions(row.options);
  if (row.positionSize !== undefined) record.positionSize = finite(row.positionSize, "positionSize");
  if (row.quotePerPoint !== undefined) record.quotePerPoint = finite(row.quotePerPoint, "quotePerPoint");
  if (row.brokerPnl !== undefined) record.brokerPnl = finite(row.brokerPnl, "brokerPnl");
  if (typeof row.confirmedAt === "string" && row.confirmedAt !== "") record.confirmedAt = row.confirmedAt;
  if (row.entryGate === "wait" || row.entryGate === "market" || row.entryGate === "missed") {
    record.entryGate = row.entryGate;
  }
  if (Array.isArray((value as { liveComments?: unknown }).liveComments)) {
    record.liveComments = (value as { liveComments: unknown[] }).liveComments.filter(
      (item): item is string => typeof item === "string" && item !== "",
    );
  }
  const storedKey = (value as { key?: unknown }).key;
  if (typeof storedKey === "string" && storedKey !== "") record.key = storedKey;
  return record;
}

function parseContract(value: unknown): SymbolContract | undefined {
  if (value === undefined || value === null) return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new MonitorJournalError(400, "contract is invalid");
  }
  const row = value as { contractSize?: unknown; minLot?: unknown; lotStep?: unknown };
  const contractSize = finite(row.contractSize, "contractSize");
  const minLot = finite(row.minLot, "minLot");
  if (!(contractSize > 0) || !(minLot > 0)) {
    throw new MonitorJournalError(400, "contract size and min lot must be greater than 0");
  }
  if (row.lotStep === undefined) return { contractSize, minLot };
  const lotStep = finite(row.lotStep, "lotStep");
  if (!(lotStep > 0)) {
    throw new MonitorJournalError(400, "lot step must be greater than 0");
  }
  return { contractSize, minLot, lotStep };
}

function parseEvent(value: unknown): MonitorEvent {
  if (!value || typeof value !== "object") {
    throw new MonitorJournalError(400, "event must be an object");
  }
  const event = value as { kind?: unknown };
  if (event.kind === "entry") return parseEntryEvent(event);
  if (event.kind === "exit") return parseExitEvent(event);
  if (event.kind === "judges") return parseJudgesEvent(event);
  throw new MonitorJournalError(400, "event kind is invalid");
}

function parseEntryEvent(value: object): MonitorEvent {
  const event = value as {
    time?: unknown;
    key?: unknown;
    functionId?: unknown;
    judges?: unknown;
    positionSize?: unknown;
  };
  return {
    kind: "entry",
    time: requiredString(event.time, "event time"),
    key: requiredString(event.key, "event key"),
    functionId: requiredString(event.functionId, "event functionId"),
    judges: parseJudgeList(event.judges),
    positionSize: finite(event.positionSize, "positionSize"),
  };
}

function parseExitEvent(value: object): MonitorEvent {
  const event = value as {
    time?: unknown;
    key?: unknown;
    functionId?: unknown;
    judges?: unknown;
    outcome?: unknown;
    cashPnl?: unknown;
  };
  if (event.outcome !== "win" && event.outcome !== "loss") {
    throw new MonitorJournalError(400, "exit outcome is invalid");
  }
  return {
    kind: "exit",
    time: requiredString(event.time, "event time"),
    key: requiredString(event.key, "event key"),
    functionId: requiredString(event.functionId, "event functionId"),
    judges: parseJudgeList(event.judges),
    outcome: event.outcome,
    cashPnl: finite(event.cashPnl, "cashPnl"),
  };
}

function parseJudgesEvent(value: object): MonitorEvent {
  const event = value as { time?: unknown; fromBar?: unknown; judges?: unknown };
  return {
    kind: "judges",
    time: requiredString(event.time, "event time"),
    fromBar: requiredString(event.fromBar, "event fromBar"),
    judges: parseJudgeList(event.judges),
  };
}

function parseJudgeList(value: unknown): ScoreJudgeId[] {
  if (!Array.isArray(value)) throw new MonitorJournalError(400, "event judges must be a list");
  return value.filter((id): id is ScoreJudgeId => typeof id === "string");
}

function parseDeleted(value: unknown[]): string[] {
  const deleted: string[] = [];
  for (const key of value) {
    if (typeof key !== "string" || key === "") {
      throw new MonitorJournalError(400, "deleted keys must be strings");
    }
    if (!deleted.includes(key)) deleted.push(key);
  }
  return deleted;
}

function requiredString(value: unknown, name: string): string {
  if (typeof value !== "string" || value === "") {
    throw new MonitorJournalError(400, `${name} is required`);
  }
  return value;
}
