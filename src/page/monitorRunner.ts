import { loadBarsForQuery } from "./barsHandler.js";
import { closedBars } from "./closedBars.js";
import {
  MONITOR_BAR_COUNT,
  MONITOR_POLL_MS,
  MonitorJournalError,
  assertMonitorName,
  deleteMonitorTrade,
  mergeMonitorJournal,
  type MonitorJournalFile,
} from "./monitorJournal.js";
import { reviewMonitorBars } from "./monitorReview.js";
import { readMonitorJournal, writeMonitorJournal } from "./monitorStore.js";
import type { ReviewRunOptions } from "./reviewModel.js";
import {
  closedScanChanged,
  closedScanKey,
  earliestMarkUnix,
  mergeSessionBars,
  type ClosedScanKey,
} from "./sessionBars.js";
import { isScoreFunctionId, isScoreJudgeId, assertScoreTarget } from "../strategy/scoreCatalog.js";
import type { ScoreJudgeId } from "../strategy/scoreCatalog.js";
import type { Bar, TimeFrame } from "../types/bars.js";
import type { SetupReport } from "../utils/setupMeasure.js";
import { toTimeString } from "../utils/time.js";
import { isTakeProfitName } from "../utils/takeProfit.js";

export class MonitorSessionError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "MonitorSessionError";
    this.status = status;
  }
}

export type MonitorSessionRequest = {
  symbol: string;
  timeframe: TimeFrame;
  measureIds: string[];
  options: ReviewRunOptions;
};

export type MonitorSnapshot = {
  running: boolean;
  symbol: string;
  timeframe: string;
  measureIds: string[];
  options: ReviewRunOptions;
  bars: Bar[];
  journal: MonitorJournalFile | null;
  status: string;
};

export type MonitorBarBatch = {
  data: Bar[];
  source?: string;
  meta?: { degraded?: boolean; mt5_error?: string | null };
};

export type MonitorFetchBars = (query: {
  symbol: string;
  timeframe: TimeFrame;
  count?: number;
  from?: number;
  to?: number;
  refresh?: boolean;
}) => Promise<MonitorBarBatch>;

export type MonitorReviewFn = (
  bars: readonly Bar[],
  measureIds: readonly string[],
  options: ReviewRunOptions,
) => Promise<SetupReport[]>;

export type MonitorRunnerDeps = {
  fetchBars: MonitorFetchBars;
  review: MonitorReviewFn;
  readJournal: (symbol: string, timeframe: TimeFrame) => Promise<MonitorJournalFile>;
  writeJournal: (journal: MonitorJournalFile) => Promise<void>;
  now?: () => number;
  intervalMs?: number;
};

export class MonitorRunner {
  private readonly deps: MonitorRunnerDeps;
  private generation = 0;
  private request: MonitorSessionRequest | undefined;
  private bars: Bar[] = [];
  private journal: MonitorJournalFile | null = null;
  private scanKey: ClosedScanKey | undefined;
  private status = "未开始";
  private running = false;
  private wake: (() => void) | undefined;
  private writeQueue: Promise<void> = Promise.resolve();
  private readonly listeners = new Set<(snapshot: MonitorSnapshot) => void>();

  constructor(deps: MonitorRunnerDeps) {
    this.deps = deps;
  }

  snapshot(): MonitorSnapshot {
    const request = this.request;
    return {
      running: this.running,
      symbol: request?.symbol ?? "",
      timeframe: request?.timeframe ?? "",
      measureIds: [...(request?.measureIds ?? [])],
      options: request?.options ?? {},
      bars: this.bars.map((bar) => ({ ...bar })),
      journal: this.journal ? structuredClone(this.journal) : null,
      status: this.status,
    };
  }

  subscribe(listener: (snapshot: MonitorSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async start(request: MonitorSessionRequest): Promise<void> {
    this.generation += 1;
    const generation = this.generation;
    this.wake?.();
    this.request = {
      symbol: request.symbol,
      timeframe: request.timeframe,
      measureIds: [...request.measureIds],
      options: request.options,
    };
    this.bars = [];
    this.scanKey = undefined;
    this.journal = await this.deps.readJournal(request.symbol, request.timeframe);
    if (this.generation !== generation) return;
    this.running = true;
    this.status = "读取K线…";
    this.publish();
    void this.loop(generation);
  }

  stop(): void {
    if (!this.running && this.generation === 0) return;
    this.generation += 1;
    this.running = false;
    this.status = "已停止";
    this.wake?.();
    this.publish();
  }

  update(measureIds: readonly string[], options: ReviewRunOptions): void {
    if (!this.running || !this.request) {
      throw new MonitorSessionError(409, "monitor is not running");
    }
    this.request = {
      ...this.request,
      measureIds: [...measureIds],
      options,
    };
  }

  async deleteTrade(key: string): Promise<void> {
    if (!this.running || !this.journal) {
      throw new MonitorSessionError(409, "monitor is not running");
    }
    this.journal = deleteMonitorTrade(this.journal, key);
    await this.persist();
    this.publish();
  }

  /** End the wait between pulls so the next pull starts now. */
  releaseWait(): void {
    this.wake?.();
  }

  private async loop(generation: number): Promise<void> {
    while (this.generation === generation) {
      await this.step(generation);
      if (this.generation !== generation) return;
      await this.delay(this.deps.intervalMs ?? MONITOR_POLL_MS);
    }
  }

  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.wake = undefined;
        resolve();
      }, ms);
      this.wake = () => {
        clearTimeout(timer);
        this.wake = undefined;
        resolve();
      };
    });
  }

  private async step(generation: number): Promise<void> {
    const request = this.request;
    if (!this.running || !request || this.generation !== generation) return;
    try {
      const now = this.now();
      const payload = await this.deps.fetchBars({
        symbol: request.symbol,
        timeframe: request.timeframe,
        count: MONITOR_BAR_COUNT,
        refresh: true,
      });
      if (this.generation !== generation || !this.request) return;
      let incoming = payload.data;
      if (this.bars.length === 0 && this.journal && this.journal.trades.length > 0) {
        const earliest = earliestMarkUnix(this.journal.trades);
        const first = incoming[0]?.time;
        if (earliest !== undefined && first !== undefined && earliest < first) {
          const older = await this.deps.fetchBars({
            symbol: request.symbol,
            timeframe: request.timeframe,
            from: earliest,
            to: now,
          });
          if (this.generation !== generation) return;
          incoming = mergeSessionBars(older.data, incoming);
        }
      }
      if (this.generation !== generation || !this.request) return;
      this.bars = mergeSessionBars(this.bars, incoming);
      const active = this.request;
      const closed = closedBars(this.bars, active.timeframe, now);
      const optionsKey = sessionOptionsKey(active.measureIds, active.options);
      const nextKey = closedScanKey(closed, optionsKey);
      if (!closedScanChanged(this.scanKey, nextKey)) {
        this.status = statusLine(payload, this.bars.length);
        this.publish();
        return;
      }
      this.status = "计算中";
      this.publish();
      const reports =
        active.measureIds.length === 0 || closed.length === 0
          ? []
          : await this.deps.review(closed, active.measureIds, active.options);
      if (this.generation !== generation || !this.request || !this.journal) return;
      const currentKey = sessionOptionsKey(this.request.measureIds, this.request.options);
      if (currentKey !== optionsKey) {
        this.status = statusLine(payload, this.bars.length);
        this.publish();
        return;
      }
      const windowStart = closed[0] ? toTimeString(closed[0].time) : undefined;
      const nextJournal = mergeMonitorJournal(this.journal, reports, {
        enabledIds: active.measureIds,
        ...(windowStart !== undefined ? { windowStart } : {}),
      });
      const changed = journalSignature(nextJournal) !== journalSignature(this.journal);
      this.journal = nextJournal;
      if (changed) await this.persist();
      if (this.generation !== generation) return;
      this.scanKey = nextKey;
      this.status = statusLine(payload, this.bars.length);
      this.publish();
    } catch (err) {
      if (this.generation !== generation) return;
      this.status = err instanceof Error ? err.message : String(err);
      this.publish();
    }
  }

  private persist(): Promise<void> {
    const task = this.writeQueue.then(async () => {
      const current = this.journal;
      if (!current) return;
      await this.deps.writeJournal(current);
    });
    this.writeQueue = task.then(
      () => undefined,
      () => undefined,
    );
    return task;
  }

  private now(): number {
    return this.deps.now ? this.deps.now() : Math.floor(Date.now() / 1000);
  }

  private publish(): void {
    const snapshot = this.snapshot();
    for (const listener of this.listeners) listener(snapshot);
  }
}

export function createLiveMonitorRunner(storeRoot?: string): MonitorRunner {
  return new MonitorRunner({
    fetchBars: async (query) => {
      const result = await loadBarsForQuery({
        symbol: query.symbol,
        timeframe: query.timeframe,
        ...(query.count !== undefined ? { count: String(query.count) } : {}),
        ...(query.from !== undefined ? { from: String(query.from) } : {}),
        ...(query.to !== undefined ? { to: String(query.to) } : {}),
        ...(query.refresh ? { refresh: "1" } : {}),
      });
      return {
        data: result.data,
        source: result.source,
        meta: result.meta,
      };
    },
    review: reviewMonitorBars,
    readJournal: (symbol, timeframe) => readMonitorJournal(symbol, timeframe, storeRoot),
    writeJournal: async (journal) => {
      await writeMonitorJournal(journal, storeRoot);
    },
  });
}

export function parseMonitorSession(body: unknown): MonitorSessionRequest {
  const record = asRecord(body);
  const symbol = typeof record.symbol === "string" ? record.symbol.trim() : "";
  const timeframe = assertMonitorName(
    symbol,
    typeof record.timeframe === "string" ? record.timeframe : "",
  );
  const measureIds = parseMeasureIds(record.measureIds);
  return {
    symbol,
    timeframe,
    measureIds,
    options: parseReviewOptions(measureIds, record),
  };
}

export function parseMonitorOptions(body: unknown): {
  measureIds: string[];
  options: ReviewRunOptions;
} {
  const record = asRecord(body);
  const measureIds = parseMeasureIds(record.measureIds);
  return { measureIds, options: parseReviewOptions(measureIds, record) };
}

export function parseMonitorDelete(body: unknown): {
  symbol: string;
  timeframe: TimeFrame;
  key: string;
} {
  const record = asRecord(body);
  const symbol = typeof record.symbol === "string" ? record.symbol.trim() : "";
  const timeframe = assertMonitorName(
    symbol,
    typeof record.timeframe === "string" ? record.timeframe : "",
  );
  if (typeof record.key !== "string" || record.key.trim() === "" || record.key.length > 200) {
    throw new MonitorSessionError(400, "key is invalid");
  }
  return { symbol, timeframe, key: record.key };
}

function sessionOptionsKey(measureIds: readonly string[], options: ReviewRunOptions): string {
  return JSON.stringify({ measureIds, options });
}

function journalSignature(book: MonitorJournalFile): string {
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

function statusLine(payload: MonitorBarBatch, count: number): string {
  const degraded = payload.meta?.degraded ? " (degraded)" : "";
  const note = payload.meta?.mt5_error ? ` ${payload.meta.mt5_error}` : "";
  return `${payload.source ?? "mt5"}${degraded} · ${count} 根${note}`;
}

function asRecord(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new MonitorSessionError(400, "session must be JSON");
  }
  return body as Record<string, unknown>;
}

function parseMeasureIds(value: unknown): string[] {
  if (!Array.isArray(value)) throw new MonitorSessionError(400, "measureIds must be a list");
  const ids: string[] = [];
  for (const id of value) {
    if (typeof id !== "string" || !isScoreFunctionId(id)) {
      throw new MonitorSessionError(400, "measure is invalid");
    }
    if (!ids.includes(id)) ids.push(id);
  }
  return ids;
}

function parseReviewOptions(
  measureIds: readonly string[],
  record: Record<string, unknown>,
): ReviewRunOptions {
  const options: ReviewRunOptions = {};
  if (measureIds.includes("measureSecondEntry")) {
    if ("entryCount" in record && record.entryCount !== undefined) {
      const count = record.entryCount;
      if (typeof count !== "number" || !Number.isInteger(count) || count < 1) {
        throw new MonitorSessionError(400, "entryCount must be an integer >= 1");
      }
      options.entryCount = count;
    }
    if ("judges" in record && record.judges !== undefined) {
      if (!Array.isArray(record.judges)) throw new MonitorSessionError(400, "judges must be a list");
      const judges: ScoreJudgeId[] = [];
      for (const id of record.judges) {
        if (typeof id !== "string" || !isScoreJudgeId(id)) {
          throw new MonitorSessionError(400, "judge is invalid");
        }
        if (!judges.includes(id)) judges.push(id);
      }
      options.judges = judges;
    }
  }
  if (record.targets !== undefined) {
    if (!record.targets || typeof record.targets !== "object" || Array.isArray(record.targets)) {
      throw new MonitorSessionError(400, "targets must be an object");
    }
    const raw = record.targets as Record<string, unknown>;
    const targets: NonNullable<ReviewRunOptions["targets"]> = {};
    for (const id of ["measureSecondEntry", "measureFailedBreakout"] as const) {
      if (!measureIds.includes(id) || raw[id] === undefined) continue;
      const value = raw[id];
      if (typeof value !== "string" || !isTakeProfitName(value)) {
        throw new MonitorSessionError(400, "target is invalid");
      }
      try {
        const chosen = assertScoreTarget(id, value);
        if (chosen !== undefined) targets[id] = chosen;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        throw new MonitorSessionError(400, message);
      }
    }
    if (Object.keys(targets).length > 0) options.targets = targets;
  }
  return options;
}

export function sessionErrorStatus(err: unknown): { status: number; message: string } {
  if (err instanceof MonitorSessionError || err instanceof MonitorJournalError) {
    return { status: err.status, message: err.message };
  }
  return { status: 500, message: err instanceof Error ? err.message : String(err) };
}
