import { randomUUID } from "node:crypto";
import { closedBars } from "./closedBars.js";
import {
  MONITOR_BAR_COUNT,
  MONITOR_POLL_MS,
  MonitorJournalError,
  acceptArmedPaper,
  applyMonitorScans,
  assertMonitorName,
  fillPaperTouches,
  assertSessionId,
  assertSessionName,
  createMonitorSession,
  deleteSessionTrade,
  pushMonitorEpoch,
  monitorTradeKey,
  sessionEquity,
  sessionToJournal,
  type MonitorJournalFile,
  type MonitorScanBatch,
  type MonitorSessionFile,
} from "./monitorJournal.js";
import type { ReviewRunOptions } from "./reviewModel.js";
import {
  closedScanChanged,
  closedScanKey,
  mergeSessionBars,
  type ClosedScanKey,
} from "./sessionBars.js";
import { isScoreFunctionId, isScoreJudgeId, assertScoreTarget } from "../strategy/scoreCatalog.js";
import type { ScoreJudgeId } from "../strategy/scoreCatalog.js";
import { timeframeSeconds, type Bar, type TimeFrame } from "../types/bars.js";
import {
  copyBarTouchPaths,
  noteBarTouch,
  pruneBarTouchPaths,
  type BarTouchPaths,
  type BarTouchSample,
} from "../utils/barTouchPath.js";
import type { SetupReport } from "../utils/setupMeasure.js";
import { toTimeString } from "../utils/time.js";
import { isTakeProfitName } from "../utils/takeProfit.js";
import type { SymbolSpec } from "./symbolSpec.js";
import {
  applyLiveJudgeScan,
  defaultLiveBroker,
  detectArmedSetups,
  cancelLivePending,
  flattenLiveTrade,
  syncLiveSession,
  type LiveBroker,
  type LiveTicket,
} from "./liveMonitor.js";
import type { Mt5Account, Mt5SymbolTrade } from "../data/fetchAccount.js";

export class MonitorSessionError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "MonitorSessionError";
    this.status = status;
  }
}

export type MonitorSessionRequest = {
  name: string;
  symbol: string;
  timeframe: TimeFrame;
  measureIds: string[];
  options: ReviewRunOptions;
  startingCapital: number;
  maxRiskRatio: number;
  maxMarginRatio: number;
  live?: boolean;
};

export type MonitorSessionView = {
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

export type MonitorSnapshot = {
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
  touchPaths?: BarTouchPaths,
) => Promise<SetupReport[]>;

export type MonitorRunnerDeps = {
  fetchBars: MonitorFetchBars;
  review: MonitorReviewFn;
  writeSession: (session: MonitorSessionFile) => Promise<void>;
  /** When set, a symbol without a contract does not start. */
  loadSymbolSpec?: (symbol: string) => Promise<SymbolSpec | null>;
  fetchAccount?: () => Promise<Mt5Account>;
  fetchSymbolTrade?: (symbol: string) => Promise<Mt5SymbolTrade>;
  liveBroker?: LiveBroker;
  now?: () => number;
  intervalMs?: number;
  createId?: () => string;
};

export class MonitorRunner {
  private readonly deps: MonitorRunnerDeps;
  private generation = 0;
  private request: MonitorSessionRequest | undefined;
  private bars: Bar[] = [];
  private session: MonitorSessionFile | null = null;
  private scanKey: ClosedScanKey | undefined;
  private status = "未开始";
  private running = false;
  private wake: (() => void) | undefined;
  private writeQueue: Promise<void> = Promise.resolve();
  private readonly touchPaths = new Map<string, BarTouchSample[]>();
  private readonly listeners = new Set<(snapshot: MonitorSnapshot) => void>();
  /** Conditions captured at start. Later form edits do not replace them. */
  private initialMeasureIds: string[] = [];
  private initialOptions: ReviewRunOptions = {};
  private readonly liveTickets = new Map<string, LiveTicket>();
  private lastArmed: Awaited<ReturnType<typeof detectArmedSetups>> = [];

  constructor(deps: MonitorRunnerDeps) {
    this.deps = deps;
  }

  snapshot(): MonitorSnapshot {
    const request = this.request;
    return {
      running: this.running,
      symbol: request?.symbol ?? "",
      timeframe: request?.timeframe ?? "",
      measureIds: [...this.initialMeasureIds],
      options: cloneReviewOptions(this.initialOptions),
      bars: this.bars.map((bar) => ({ ...bar })),
      journal: this.session ? sessionToJournal(this.session) : null,
      session: this.session ? sessionView(this.session) : null,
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
    this.initialMeasureIds = [...request.measureIds];
    this.initialOptions = cloneReviewOptions(request.options);
    this.request = {
      name: request.name,
      symbol: request.symbol,
      timeframe: request.timeframe,
      measureIds: [...this.initialMeasureIds],
      options: cloneReviewOptions(this.initialOptions),
      startingCapital: request.startingCapital,
      maxRiskRatio: request.maxRiskRatio,
      maxMarginRatio: request.maxMarginRatio,
      ...(request.live ? { live: true } : {}),
    };
    this.bars = [];
    this.liveTickets.clear();
    this.touchPaths.clear();
    this.scanKey = undefined;
    if (!(request.startingCapital > 0)) {
      throw new MonitorSessionError(400, "startingCapital must be a finite number greater than 0");
    }
    const now = this.now();
    const detectFrom = toTimeString(barOpenUnix(now, request.timeframe));
    let spec = this.deps.loadSymbolSpec ? await this.deps.loadSymbolSpec(request.symbol) : null;
    if (this.generation !== generation) return;
    if (this.deps.loadSymbolSpec && !spec) {
      throw new MonitorSessionError(400, `symbol ${request.symbol} has no contract size`);
    }
    if (request.live && spec && this.deps.fetchSymbolTrade) {
      const volume = await this.deps.fetchSymbolTrade(request.symbol);
      spec = { ...spec, minLot: volume.volumeMin, lotStep: volume.volumeStep };
    }
    this.session = createMonitorSession({
      id: this.deps.createId ? this.deps.createId() : randomUUID(),
      name: request.name,
      startedAt: toTimeString(now),
      symbol: request.symbol,
      timeframe: request.timeframe,
      startingCapital: request.startingCapital,
      maxRiskRatio: request.maxRiskRatio,
      maxMarginRatio: request.maxMarginRatio,
      ...(spec
        ? {
            contract: {
              contractSize: spec.contractSize,
              minLot: spec.minLot,
              ...(spec.lotStep !== undefined ? { lotStep: spec.lotStep } : {}),
            },
          }
        : {}),
      ...(request.live ? { live: true } : {}),
      detectFrom,
      measureIds: request.measureIds,
      options: request.options,
    });
    if (this.generation !== generation) return;
    this.running = true;
    this.status = "读取K线…";
    await this.persist();
    if (this.generation !== generation) return;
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

  async releaseLive(): Promise<void> {
    if (!this.session?.live) return;
    await cancelLivePending(this.broker());
  }

  async resume(session: MonitorSessionFile): Promise<void> {
    this.generation += 1;
    const generation = this.generation;
    this.wake?.();
    const epoch = session.epochs[session.epochs.length - 1];
    this.initialMeasureIds = [...(epoch?.measureIds ?? [])];
    this.initialOptions = cloneReviewOptions(epoch?.options ?? {});
    this.request = {
      name: session.name,
      symbol: session.symbol,
      timeframe: session.timeframe,
      measureIds: [...this.initialMeasureIds],
      options: cloneReviewOptions(this.initialOptions),
      startingCapital: session.startingCapital,
      maxRiskRatio: session.maxRiskRatio,
      maxMarginRatio: session.maxMarginRatio ?? 0,
      ...(session.live ? { live: true } : {}),
    };
    this.bars = [];
    this.liveTickets.clear();
    this.touchPaths.clear();
    this.scanKey = undefined;
    this.session = session;
    if (this.generation !== generation) return;
    this.running = true;
    this.status = "读取K线…";
    await this.persist();
    if (this.generation !== generation) return;
    this.publish();
    void this.loop(generation);
  }

  /** Wait until the session file write that already started has finished. */
  settled(): Promise<void> {
    return this.writeQueue;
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

  /** Put the start conditions back onto the live request before the next scan. */
  private restoreInitialRequest(): void {
    if (!this.request) return;
    this.request = {
      ...this.request,
      measureIds: [...this.initialMeasureIds],
      options: cloneReviewOptions(this.initialOptions),
    };
  }

  async deleteTrade(key: string): Promise<void> {
    if (!this.running || !this.session) {
      throw new MonitorSessionError(409, "monitor is not running");
    }
    if (this.session.live) {
      await flattenLiveTrade(this.session, key, this.liveTickets, this.broker());
    }
    this.session = deleteSessionTrade(this.session, key);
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
      const book = this.session;
      if (!book) return;
      const opened = barOpenUnix(now, request.timeframe);
      const payload =
        this.bars.length === 0
          ? await this.deps.fetchBars({
              symbol: request.symbol,
              timeframe: request.timeframe,
              from: opened - MONITOR_BAR_COUNT * timeframeSeconds(request.timeframe),
              to: now,
              refresh: true,
            })
          : await this.deps.fetchBars({
              symbol: request.symbol,
              timeframe: request.timeframe,
              count: MONITOR_BAR_COUNT,
              refresh: true,
            });
      if (this.generation !== generation || !this.request || !this.session) return;
      this.bars = mergeSessionBars(this.bars, payload.data);
      for (const bar of payload.data) noteBarTouch(this.touchPaths, bar, now);
      pruneBarTouchPaths(this.touchPaths, this.bars);
      this.restoreInitialRequest();
      const active = this.request;
      this.session = pushMonitorEpoch(
        this.session,
        toTimeString(opened),
        active.measureIds,
        active.options,
        toTimeString(now),
      );
      const closed = closedBars(this.bars, active.timeframe, now);
      const optionsKey = sessionOptionsKey(active.measureIds, active.options);
      const nextKey = closedScanKey(closed, optionsKey);
      if (!closedScanChanged(this.scanKey, nextKey)) {
        const forming = this.bars[this.bars.length - 1];
        const lastClosed = closed[closed.length - 1];
        const liveForming = forming && lastClosed && forming.time > lastClosed.time ? forming : undefined;
        if (this.session.live) {
          this.session = await syncLiveSession({
            session: this.session,
            closed,
            ...(liveForming ? { forming: liveForming } : {}),
            armed: this.lastArmed,
            tickets: this.liveTickets,
            broker: this.broker(),
            now,
          });
          await this.persist();
        } else {
          const filled = fillPaperTouches(this.session, liveForming);
          if (filled !== this.session) {
            this.session = filled;
            await this.persist();
          }
        }
        this.status = statusLine(payload, this.bars.length);
        this.publish();
        return;
      }
      this.status = "计算中";
      this.publish();
      const reports =
        active.measureIds.length === 0 || closed.length === 0
          ? []
          : await this.deps.review(
              closed,
              active.measureIds,
              active.options,
              copyBarTouchPaths(this.touchPaths),
            );
      if (this.generation !== generation || !this.request || !this.session) return;
      const currentKey = sessionOptionsKey(this.request.measureIds, this.request.options);
      if (currentKey !== optionsKey) {
        this.status = statusLine(payload, this.bars.length);
        this.publish();
        return;
      }
      const frozen = await this.frozenReviews(closed, active, generation);
      if (frozen === undefined || this.generation !== generation || !this.session) return;
      const epoch = this.session.epochs[this.session.epochs.length - 1];
      const nextSession = this.session.live
        ? await this.scanLive(closed, active, reports, epoch?.from ?? book.detectFrom)
        : await this.scanPaper(closed, active, reports, frozen, epoch?.from ?? book.detectFrom);
      const changed = sessionSignature(nextSession) !== sessionSignature(book);
      this.session = nextSession;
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

  private async frozenReviews(
    closed: readonly Bar[],
    active: MonitorSessionRequest,
    generation: number,
  ): Promise<MonitorScanBatch[] | undefined> {
    const session = this.session;
    if (!session) return [];
    const groups = new Map<string, { measureIds: string[]; options: ReviewRunOptions }>();
    for (const row of session.trades) {
      if (row.trade.outcome === "win" || row.trade.outcome === "loss") continue;
      if (session.deleted.includes(row.key)) continue;
      const options = row.options ?? {};
      const same =
        sessionOptionsKey([row.functionId], options) ===
          sessionOptionsKey([row.functionId], active.options) &&
        active.measureIds.includes(row.functionId);
      if (same) continue;
      const key = sessionOptionsKey([], options);
      const group = groups.get(key) ?? { measureIds: [], options };
      if (!group.measureIds.includes(row.functionId)) group.measureIds.push(row.functionId);
      groups.set(key, group);
    }
    const frozen: MonitorScanBatch[] = [];
    for (const group of groups.values()) {
      if (closed.length === 0 || group.measureIds.length === 0) continue;
      const reports = await this.deps.review(
        closed,
        group.measureIds,
        group.options,
        copyBarTouchPaths(this.touchPaths),
      );
      if (this.generation !== generation) return undefined;
      frozen.push({ measureIds: group.measureIds, options: group.options, reports });
    }
    return frozen;
  }

  private broker(): LiveBroker {
    return this.deps.liveBroker ?? defaultLiveBroker;
  }

  private async scanPaper(
    closed: readonly Bar[],
    active: MonitorSessionRequest,
    reports: SetupReport[],
    frozen: MonitorScanBatch[],
    currentFrom: string,
  ): Promise<MonitorSessionFile> {
    const session = this.session;
    if (!session) throw new MonitorSessionError(500, "session is missing");
    const forming = this.bars[this.bars.length - 1];
    const lastClosed = closed[closed.length - 1];
    const liveForming = forming && lastClosed && forming.time > lastClosed.time ? forming : undefined;
    const scanned = applyMonitorScans(session, {
      currentFrom,
      current: {
        measureIds: active.measureIds,
        options: active.options,
        reports,
      },
      frozen,
      confirm: confirmQuote(closed, forming),
    });
    const armed = await detectArmedSetups({
      closed,
      ...(liveForming ? { forming: liveForming } : {}),
      timeframe: active.timeframe,
      measureIds: active.measureIds,
      options: active.options,
      detectFrom: session.detectFrom,
      currentFrom,
      review: (bars, measureIds, options) => this.deps.review(bars, measureIds, options),
    });
    this.lastArmed = armed;
    const accepted = acceptArmedPaper(
      scanned,
      armed,
      liveForming,
      lastClosed ? toTimeString(lastClosed.time) : session.detectFrom,
    );
    return fillPaperTouches(accepted, liveForming);
  }

  private async scanLive(
    closed: readonly Bar[],
    active: MonitorSessionRequest,
    reports: SetupReport[],
    currentFrom: string,
  ): Promise<MonitorSessionFile> {
    const session = this.session;
    if (!session) throw new MonitorSessionError(500, "session is missing");
    const seeding = session.seenSignals === undefined;
    const judged = applyLiveJudgeScan(session, reports);
    const forming = this.bars[this.bars.length - 1];
    const lastClosed = closed[closed.length - 1];
    const armed = await detectArmedSetups({
      closed,
      ...(forming && lastClosed && forming.time > lastClosed.time ? { forming } : {}),
      timeframe: active.timeframe,
      measureIds: active.measureIds,
      options: active.options,
      detectFrom: session.detectFrom,
      currentFrom,
      review: (bars, measureIds, options) => this.deps.review(bars, measureIds, options),
    });
    this.lastArmed = armed;
    const synced = await syncLiveSession({
      session: judged,
      closed,
      ...(forming && lastClosed && forming.time > lastClosed.time ? { forming } : {}),
      armed,
      ...(seeding ? {} : { reports }),
      detectFrom: session.detectFrom,
      currentFrom,
      tickets: this.liveTickets,
      broker: this.broker(),
      now: this.now(),
    });
    const visible = reports.flatMap((report) =>
      report.trades.map((trade) => monitorTradeKey(report.functionId, trade)),
    );
    return { ...synced, seenSignals: [...new Set([...(session.seenSignals ?? []), ...visible])] };
  }

  private persist(): Promise<void> {
    const task = this.writeQueue.then(async () => {
      const current = this.session;
      if (!current) return;
      await this.deps.writeSession(current);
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

export function parseMonitorSession(body: unknown): MonitorSessionRequest {
  const record = asRecord(body);
  const symbol = typeof record.symbol === "string" ? record.symbol.trim() : "";
  const timeframe = assertMonitorName(
    symbol,
    typeof record.timeframe === "string" ? record.timeframe : "",
  );
  const measureIds = parseMeasureIds(record.measureIds);
  return {
    name: assertSessionName(record.name),
    symbol,
    timeframe,
    measureIds,
    options: parseReviewOptions(measureIds, record),
    startingCapital: 0,
    maxRiskRatio: parseRiskPercent(record.maxRiskPercent, "maxRiskPercent"),
    maxMarginRatio: parseRiskPercent(record.maxMarginPercent, "maxMarginPercent"),
    ...(record.live === true ? { live: true } : {}),
  };
}

export function parseMonitorSessionId(value: unknown): string {
  try {
    return assertSessionId(value);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new MonitorSessionError(400, message);
  }
}

export function parseMonitorOptions(body: unknown): {
  measureIds: string[];
  options: ReviewRunOptions;
} {
  const record = asRecord(body);
  const measureIds = parseMeasureIds(record.measureIds);
  return { measureIds, options: parseReviewOptions(measureIds, record) };
}

export function parseMonitorPatch(body: unknown): {
  id: string;
  measureIds: string[];
  options: ReviewRunOptions;
} {
  const record = asRecord(body);
  const next = parseMonitorOptions(body);
  return { id: parseMonitorSessionId(record.id), ...next };
}

export function parseMonitorDelete(body: unknown): { id: string; key: string } {
  const record = asRecord(body);
  if (typeof record.key !== "string" || record.key.trim() === "" || record.key.length > 200) {
    throw new MonitorSessionError(400, "key is invalid");
  }
  return { id: parseMonitorSessionId(record.id), key: record.key };
}

function cloneReviewOptions(options: ReviewRunOptions): ReviewRunOptions {
  return {
    ...(options.entryCount !== undefined ? { entryCount: options.entryCount } : {}),
    ...(options.judges !== undefined ? { judges: [...options.judges] } : {}),
    ...(options.targets !== undefined ? { targets: { ...options.targets } } : {}),
  };
}

function sessionOptionsKey(measureIds: readonly string[], options: ReviewRunOptions): string {
  return JSON.stringify({ measureIds, options });
}

function sessionSignature(book: MonitorSessionFile): string {
  return JSON.stringify({
    epochs: book.epochs,
    events: book.events,
    deleted: book.deleted,
    trades: book.trades.map((row) => ({
      key: row.key,
      judges: row.judges ?? [],
      positionSize: row.positionSize ?? null,
      outcome: row.trade.outcome,
      activeStop: row.trade.activeStop,
      activeTarget: row.trade.activeTarget,
      exit: row.trade.exit ?? null,
      remaining: row.trade.remainingSize,
    })),
  });
}

function sessionView(book: MonitorSessionFile): MonitorSessionView {
  return {
    id: book.id,
    name: book.name,
    startedAt: book.startedAt,
    startingCapital: book.startingCapital,
    maxRiskRatio: book.maxRiskRatio,
    maxMarginRatio: book.maxMarginRatio ?? null,
    detectFrom: book.detectFrom,
    equity: sessionEquity(book),
    live: book.live === true,
  };
}

function barOpenUnix(now: number, timeframe: TimeFrame): number {
  const span = timeframeSeconds(timeframe);
  return Math.floor(now / span) * span;
}

function parseRiskPercent(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || !(value > 0) || value > 100) {
    throw new MonitorSessionError(400, `${field} must be greater than 0 and at most 100`);
  }
  return value / 100;
}

function confirmQuote(closed: readonly Bar[], forming: Bar | undefined): {
  price: number;
  bars: readonly Bar[];
  at: string;
} {
  const last = closed[closed.length - 1];
  const live = forming && last && forming.time > last.time ? forming : last;
  const bars = live && forming && last && forming.time > last.time ? [...closed, forming] : closed;
  return {
    price: live?.close ?? 0,
    bars,
    at: last ? toTimeString(last.time) : "",
  };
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
