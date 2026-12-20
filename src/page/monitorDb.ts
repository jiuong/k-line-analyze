import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  MonitorJournalError,
  assertSessionId,
  deleteSessionTrade,
  monitorSummary,
  parseMonitorSessionFile,
  sessionEquity,
  sessionToJournal,
  type MonitorJournalFile,
  type MonitorSessionFile,
  type MonitorSummary,
} from "./monitorJournal.js";
import type { ReviewRunOptions } from "./reviewModel.js";
import { DEFAULT_MONITOR_STORE_ROOT } from "./monitorStore.js";
import type { TimeFrame } from "../types/bars.js";

export type SessionStatus = "running" | "stopped";

export type StoredMonitorSummary = MonitorSummary & { equity: number };

export type MonitorSessionListItem = {
  id: string;
  name: string;
  symbol: string;
  timeframe: TimeFrame;
  startedAt: string;
  detectFrom: string;
  status: SessionStatus;
  summary: StoredMonitorSummary;
};

export type MonitorSessionDetail = MonitorSessionListItem & {
  lastBarTime: string | null;
  startingCapital: number;
  maxRiskRatio: number;
  maxMarginRatio: number | null;
  live: boolean;
  measureIds: string[];
  options: ReviewRunOptions;
  journal: MonitorJournalFile;
};

type SessionRow = {
  id: string;
  name: string;
  symbol: string;
  timeframe: string;
  started_at: string;
  detect_from: string;
  stopped_at: string | null;
  last_bar_time: string | null;
  starting_capital: number;
  max_risk_ratio: number;
  max_margin_ratio: number | null;
  contract: string | null;
  live: number | null;
  live_equity: number | null;
  seen_signals: string | null;
  status: string;
  epochs: string;
  deleted: string;
  events: string;
  count: number;
  win_rate: number | null;
  payoff_ratio: number | null;
  total_pnl: number | null;
  equity: number;
};

type TradeRow = {
  key: string;
  function_id: string;
  judges: string;
  options: string;
  position_size: number | null;
  quote_per_point: number | null;
  broker_pnl: number | null;
  confirmed_at: string | null;
  entry_gate: string | null;
  live_comments: string | null;
  trade: string;
};

const SCHEMA = `
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  symbol TEXT NOT NULL,
  timeframe TEXT NOT NULL,
  started_at TEXT NOT NULL,
  detect_from TEXT NOT NULL,
  stopped_at TEXT,
  last_bar_time TEXT,
  starting_capital REAL NOT NULL,
  max_risk_ratio REAL NOT NULL,
  max_margin_ratio REAL,
  contract TEXT,
  status TEXT NOT NULL,
  epochs TEXT NOT NULL,
  deleted TEXT NOT NULL,
  events TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS trades (
  session_id TEXT NOT NULL,
  key TEXT NOT NULL,
  function_id TEXT NOT NULL,
  judges TEXT NOT NULL,
  options TEXT NOT NULL,
  position_size REAL,
  quote_per_point REAL,
  trade TEXT NOT NULL,
  PRIMARY KEY (session_id, key),
  FOREIGN KEY (session_id) REFERENCES sessions(id)
);
CREATE TABLE IF NOT EXISTS summaries (
  session_id TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  win_rate REAL,
  payoff_ratio REAL,
  total_pnl REAL,
  equity REAL NOT NULL,
  FOREIGN KEY (session_id) REFERENCES sessions(id)
);
`;

export class MonitorDb {
  private readonly db: DatabaseSync;

  constructor(file: string) {
    mkdirSync(path.dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec(SCHEMA);
    ensureColumn(this.db, "sessions", "contract", "TEXT");
    ensureColumn(this.db, "sessions", "max_margin_ratio", "REAL");
    ensureColumn(this.db, "sessions", "live", "INTEGER");
    ensureColumn(this.db, "sessions", "live_equity", "REAL");
    ensureColumn(this.db, "sessions", "seen_signals", "TEXT");
    ensureColumn(this.db, "trades", "quote_per_point", "REAL");
    ensureColumn(this.db, "trades", "broker_pnl", "REAL");
    ensureColumn(this.db, "trades", "confirmed_at", "TEXT");
    ensureColumn(this.db, "trades", "entry_gate", "TEXT");
    ensureColumn(this.db, "trades", "live_comments", "TEXT");
  }

  close(): void {
    this.db.close();
  }

  hasName(name: string): boolean {
    const row = this.db.prepare("SELECT id FROM sessions WHERE name = ?").get(name) as
      | { id: string }
      | undefined;
    return row !== undefined;
  }

  /** Sessions left running by a previous process are stopped. Polling does not resume. */
  retireRunning(stoppedAt: string): void {
    this.db.prepare(
      "UPDATE sessions SET status = 'stopped', stopped_at = ? WHERE status = 'running'",
    ).run(stoppedAt);
  }

  markRunning(id: string): void {
    assertSessionId(id);
    this.db.prepare("UPDATE sessions SET status = 'running', stopped_at = NULL WHERE id = ?").run(id);
  }

  saveSession(
    session: MonitorSessionFile,
    meta: { status: SessionStatus; stoppedAt?: string | null; lastBarTime?: string | null },
  ): void {
    const checked = parseMonitorSessionFile(session);
    const existing = this.sessionRow(checked.id);
    if (existing && statusOf(existing.status) === "stopped" && meta.status === "running") return;
    const journal = sessionToJournal(checked);
    const summary = monitorSummary(journal);
    const equity = sessionEquity(checked);
    const stoppedAt = meta.status === "stopped" ? (meta.stoppedAt ?? null) : null;
    this.transaction(() => {
      this.db.prepare(
        `INSERT INTO sessions (
          id, name, symbol, timeframe, started_at, detect_from, stopped_at, last_bar_time,
          starting_capital, max_risk_ratio, max_margin_ratio, contract, live, live_equity, seen_signals, status, epochs, deleted, events
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          symbol = excluded.symbol,
          timeframe = excluded.timeframe,
          started_at = excluded.started_at,
          detect_from = excluded.detect_from,
          stopped_at = excluded.stopped_at,
          last_bar_time = COALESCE(excluded.last_bar_time, sessions.last_bar_time),
          starting_capital = excluded.starting_capital,
          max_risk_ratio = excluded.max_risk_ratio,
          max_margin_ratio = excluded.max_margin_ratio,
          contract = excluded.contract,
          live = excluded.live,
          live_equity = excluded.live_equity,
          seen_signals = excluded.seen_signals,
          status = excluded.status,
          epochs = excluded.epochs,
          deleted = excluded.deleted,
          events = excluded.events`,
      ).run(
        checked.id,
        checked.name,
        checked.symbol,
        checked.timeframe,
        checked.startedAt,
        checked.detectFrom,
        stoppedAt,
        meta.lastBarTime ?? null,
        checked.startingCapital,
        checked.maxRiskRatio,
        checked.maxMarginRatio ?? null,
        checked.contract ? JSON.stringify(checked.contract) : null,
        checked.live ? 1 : 0,
        checked.liveEquity ?? null,
        checked.seenSignals ? JSON.stringify(checked.seenSignals) : null,
        meta.status,
        JSON.stringify(checked.epochs),
        JSON.stringify(checked.deleted),
        JSON.stringify(checked.events),
      );
      this.db.prepare("DELETE FROM trades WHERE session_id = ?").run(checked.id);
      const insert = this.db.prepare(
        `INSERT INTO trades (
          session_id, key, function_id, judges, options, position_size, quote_per_point, broker_pnl, confirmed_at, entry_gate, live_comments, trade
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const row of checked.trades) {
        insert.run(
          checked.id,
          row.key,
          row.functionId,
          JSON.stringify(row.judges ?? []),
          JSON.stringify(row.options ?? {}),
          row.positionSize ?? null,
          row.quotePerPoint ?? null,
          row.brokerPnl ?? null,
          row.confirmedAt ?? null,
          row.entryGate ?? null,
          row.liveComments ? JSON.stringify(row.liveComments) : null,
          JSON.stringify(row.trade),
        );
      }
      this.db.prepare(
        `INSERT INTO summaries (session_id, count, win_rate, payoff_ratio, total_pnl, equity)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(session_id) DO UPDATE SET
           count = excluded.count,
           win_rate = excluded.win_rate,
           payoff_ratio = excluded.payoff_ratio,
           total_pnl = excluded.total_pnl,
           equity = excluded.equity`,
      ).run(
        checked.id,
        summary.count,
        summary.winRate,
        summary.payoffRatio,
        summary.totalPnl,
        equity,
      );
    });
  }

  touchLastBar(id: string, lastBarTime: string): void {
    this.db.prepare("UPDATE sessions SET last_bar_time = ? WHERE id = ? AND status = 'running'").run(lastBarTime, id);
  }

  markStopped(id: string, stoppedAt: string, lastBarTime: string | null): void {
    this.db.prepare(
      `UPDATE sessions
       SET status = 'stopped', stopped_at = ?, last_bar_time = COALESCE(?, last_bar_time)
       WHERE id = ?`,
    ).run(stoppedAt, lastBarTime, id);
  }

  list(): MonitorSessionListItem[] {
    const rows = this.db.prepare(
      `SELECT sessions.*, summaries.count, summaries.win_rate, summaries.payoff_ratio,
              summaries.total_pnl, summaries.equity
       FROM sessions
       JOIN summaries ON summaries.session_id = sessions.id
       ORDER BY started_at DESC, id DESC`,
    ).all() as unknown as SessionRow[];
    return rows.map((row) => this.toListItem(row));
  }

  detail(id: string): MonitorSessionDetail | null {
    assertSessionId(id);
    const row = this.sessionRow(id);
    if (!row) return null;
    const trades = this.db.prepare(
      `SELECT key, function_id, judges, options, position_size, quote_per_point, broker_pnl, confirmed_at, entry_gate, live_comments, trade
       FROM trades WHERE session_id = ? ORDER BY key`,
    ).all(id) as unknown as TradeRow[];
    const session = sessionFromParts(row, trades);
    const initial = session.epochs[0];
    return {
      ...this.toListItem(row),
      lastBarTime: row.last_bar_time,
      startingCapital: session.startingCapital,
      maxRiskRatio: session.maxRiskRatio,
      maxMarginRatio: session.maxMarginRatio ?? null,
      live: session.live === true,
      measureIds: [...(initial?.measureIds ?? [])],
      options: initial?.options ?? {},
      journal: sessionToJournal(session),
    };
  }

  readSession(id: string): { session: MonitorSessionFile; status: SessionStatus; stoppedAt: string | null; lastBarTime: string | null } | null {
    assertSessionId(id);
    const row = this.sessionRow(id);
    if (!row) return null;
    const trades = this.db.prepare(
      `SELECT key, function_id, judges, options, position_size, quote_per_point, broker_pnl, confirmed_at, entry_gate, live_comments, trade
       FROM trades WHERE session_id = ? ORDER BY key`,
    ).all(id) as unknown as TradeRow[];
    return {
      session: sessionFromParts(row, trades),
      status: statusOf(row.status),
      stoppedAt: row.stopped_at,
      lastBarTime: row.last_bar_time,
    };
  }

  removeSession(id: string): void {
    assertSessionId(id);
    const row = this.db.prepare("SELECT id FROM sessions WHERE id = ?").get(id) as { id: string } | undefined;
    if (!row) throw new MonitorJournalError(404, "session was not found");
    this.transaction(() => {
      this.db.prepare("DELETE FROM trades WHERE session_id = ?").run(id);
      this.db.prepare("DELETE FROM summaries WHERE session_id = ?").run(id);
      this.db.prepare("DELETE FROM sessions WHERE id = ?").run(id);
    });
  }

  deleteTrade(id: string, key: string): void {
    const current = this.readSession(id);
    if (!current) throw new MonitorJournalError(404, "session was not found");
    this.saveSession(deleteSessionTrade(current.session, key), {
      status: current.status,
      stoppedAt: current.stoppedAt,
      lastBarTime: current.lastBarTime,
    });
  }

  private sessionRow(id: string): SessionRow | undefined {
    return this.db.prepare(
      `SELECT sessions.*, summaries.count, summaries.win_rate, summaries.payoff_ratio,
              summaries.total_pnl, summaries.equity
       FROM sessions
       JOIN summaries ON summaries.session_id = sessions.id
       WHERE sessions.id = ?`,
    ).get(id) as SessionRow | undefined;
  }

  private toListItem(row: SessionRow): MonitorSessionListItem {
    return {
      id: row.id,
      name: row.name,
      symbol: row.symbol,
      timeframe: row.timeframe as TimeFrame,
      startedAt: row.started_at,
      detectFrom: row.detect_from,
      status: statusOf(row.status),
      summary: {
        count: row.count,
        winRate: row.win_rate,
        payoffRatio: row.payoff_ratio,
        totalPnl: row.total_pnl,
        equity: row.equity,
      },
    };
  }

  private transaction(work: () => void): void {
    this.db.exec("BEGIN");
    try {
      work();
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }
}

export function openMonitorDb(storeRoot: string = DEFAULT_MONITOR_STORE_ROOT): MonitorDb {
  return new MonitorDb(path.join(storeRoot, "monitor.db"));
}

export function isDuplicateSessionName(err: unknown): boolean {
  return err instanceof Error && err.message.includes("UNIQUE");
}

function ensureColumn(db: DatabaseSync, table: string, column: string, type: string): void {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (columns.some((item) => item.name === column)) return;
  db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
}

function statusOf(value: string): SessionStatus {
  if (value === "running" || value === "stopped") return value;
  throw new MonitorJournalError(500, "session status is invalid");
}

function sessionFromParts(row: SessionRow, trades: readonly TradeRow[]): MonitorSessionFile {
  return parseMonitorSessionFile({
    id: row.id,
    name: row.name,
    startedAt: row.started_at,
    symbol: row.symbol,
    timeframe: row.timeframe,
    startingCapital: row.starting_capital,
    maxRiskRatio: row.max_risk_ratio,
    ...(row.max_margin_ratio === null ? {} : { maxMarginRatio: row.max_margin_ratio }),
    ...(row.contract ? { contract: JSON.parse(row.contract) as unknown } : {}),
    ...(row.live === 1 ? { live: true } : {}),
    ...(row.live_equity === null || row.live_equity === undefined ? {} : { liveEquity: row.live_equity }),
    ...(row.seen_signals ? { seenSignals: JSON.parse(row.seen_signals) as unknown } : {}),
    detectFrom: row.detect_from,
    epochs: JSON.parse(row.epochs) as unknown,
    events: JSON.parse(row.events) as unknown,
    deleted: JSON.parse(row.deleted) as unknown,
    trades: trades.map((item) => ({
      key: item.key,
      functionId: item.function_id,
      judges: JSON.parse(item.judges) as unknown,
      options: JSON.parse(item.options) as unknown,
      ...(item.position_size === null ? {} : { positionSize: item.position_size }),
      ...(item.quote_per_point === null ? {} : { quotePerPoint: item.quote_per_point }),
      ...(item.broker_pnl === null || item.broker_pnl === undefined ? {} : { brokerPnl: item.broker_pnl }),
      ...(item.confirmed_at ? { confirmedAt: item.confirmed_at } : {}),
      ...(item.entry_gate === "wait" || item.entry_gate === "market" || item.entry_gate === "missed"
        ? { entryGate: item.entry_gate }
        : {}),
      ...(item.live_comments ? { liveComments: JSON.parse(item.live_comments) as unknown } : {}),
      trade: JSON.parse(item.trade) as unknown,
    })),
  });
}
