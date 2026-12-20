import { reviewMonitorBars } from "./monitorReview.js";
import { specFromCatalog } from "./symbolSpec.js";
import { loadTradingCatalog, type TradingCatalog } from "./tradingCatalog.js";
import {
  isDuplicateSessionName,
  openMonitorDb,
  type MonitorDb,
  type MonitorSessionDetail,
  type MonitorSessionListItem,
} from "./monitorDb.js";
import { MonitorJournalError } from "./monitorJournal.js";
import { loadBarsForQuery } from "./barsHandler.js";
import {
  MonitorRunner,
  MonitorSessionError,
  type MonitorSessionRequest,
  type MonitorSnapshot,
} from "./monitorRunner.js";
import type { ReviewRunOptions } from "./reviewModel.js";
import { toTimeString } from "../utils/time.js";
import { fetchAccount, fetchSymbolTrade, type Mt5Account } from "../data/fetchAccount.js";
import { cancelLivePending, refreshLiveJournal, defaultLiveBroker, type LiveBroker } from "./liveMonitor.js";
import { assertDemoAccount } from "./mt5Demo.js";

export type MonitorStreamPayload = {
  sessions: MonitorSnapshot[];
};

export type MonitorSessionHubDeps = {
  db: MonitorDb;
  createRunner: () => MonitorRunner;
  fetchAccount?: () => Promise<Mt5Account>;
  liveBroker?: LiveBroker;
  now?: () => number;
};

export class MonitorSessionHub {
  private readonly runners = new Map<string, MonitorRunner>();
  private readonly lastBar = new Map<string, string>();
  private readonly listeners = new Set<() => void>();

  constructor(private readonly deps: MonitorSessionHubDeps) {}

  snapshot(): MonitorStreamPayload {
    const sessions: MonitorSnapshot[] = [];
    for (const runner of this.runners.values()) {
      const snap = runner.snapshot();
      if (snap.running) sessions.push(snap);
    }
    return { sessions };
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  list(): MonitorSessionListItem[] {
    for (const row of this.deps.db.list()) this.settleIdle(row.id);
    return this.deps.db.list();
  }

  async detail(id: string): Promise<MonitorSessionDetail | null> {
    this.settleIdle(id);
    await this.refreshLiveDetail(id);
    return this.deps.db.detail(id);
  }

  async start(request: MonitorSessionRequest): Promise<{ id: string; name: string; running: true }> {
    if (this.deps.db.hasName(request.name)) {
      throw new MonitorSessionError(409, "session name is already used");
    }
    let account: Mt5Account;
    try {
      account = await (this.deps.fetchAccount ?? fetchAccount)();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new MonitorSessionError(503, message);
    }
    if (!(account.balance > 0)) {
      throw new MonitorSessionError(400, "MT5 balance must be greater than 0");
    }
    if (request.live) {
      try {
        assertDemoAccount(account);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        throw new MonitorSessionError(400, message);
      }
      if (this.hasLiveSession()) {
        throw new MonitorSessionError(409, "a live session is already running");
      }
    }
    const runner = this.deps.createRunner();
    try {
      await runner.start({ ...request, startingCapital: account.balance });
    } catch (err) {
      runner.stop();
      throw err;
    }
    const id = runner.snapshot().session?.id;
    if (!id) {
      runner.stop();
      throw new MonitorSessionError(500, "session did not start");
    }
    this.runners.set(id, runner);
    runner.subscribe(() => {
      if (!this.runners.has(id)) return;
      this.noteBars(runner);
      this.publish();
    });
    this.noteBars(runner);
    this.publish();
    return { id, name: request.name, running: true };
  }

  async remove(id: string): Promise<void> {
    const runner = this.runners.get(id);
    if (runner) await this.park(id, runner);
    if (!this.deps.db.readSession(id)) {
      throw new MonitorJournalError(404, "session was not found");
    }
    this.lastBar.delete(id);
    this.deps.db.removeSession(id);
    this.publish();
  }

  async stop(id: string): Promise<void> {
    const runner = this.runners.get(id);
    if (!runner) {
      if (!this.deps.db.readSession(id)) {
        throw new MonitorJournalError(404, "session was not found");
      }
      this.settleIdle(id);
      this.publish();
      return;
    }
    await this.park(id, runner);
    this.publish();
  }

  async resume(id: string): Promise<{ id: string; name: string; running: true }> {
    if (this.runners.has(id)) throw new MonitorSessionError(409, "monitor is already running");
    const stored = this.deps.db.readSession(id);
    if (!stored) throw new MonitorJournalError(404, "session was not found");
    if (stored.session.live !== true) throw new MonitorSessionError(409, "only a live session can be resumed");
    if (this.hasLiveSession()) throw new MonitorSessionError(409, "a live session is already running");
    let account: Mt5Account;
    try {
      account = await (this.deps.fetchAccount ?? fetchAccount)();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new MonitorSessionError(503, message);
    }
    try {
      assertDemoAccount(account);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new MonitorSessionError(400, message);
    }
    this.deps.db.markRunning(id);
    const runner = this.deps.createRunner();
    try {
      await runner.resume(stored.session);
    } catch (err) {
      runner.stop();
      this.deps.db.markStopped(id, this.now(), stored.lastBarTime);
      throw err;
    }
    this.runners.set(id, runner);
    runner.subscribe(() => {
      if (!this.runners.has(id)) return;
      this.noteBars(runner);
      this.publish();
    });
    this.noteBars(runner);
    this.publish();
    return { id, name: stored.session.name, running: true };
  }

  async stopAll(): Promise<void> {
    for (const id of [...this.runners.keys()]) {
      const runner = this.runners.get(id);
      if (runner) await this.park(id, runner);
    }
    this.publish();
  }

  async close(): Promise<void> {
    await this.stopAll();
    this.deps.db.close();
  }

  update(id: string, measureIds: readonly string[], options: ReviewRunOptions): void {
    const runner = this.runners.get(id);
    if (!runner) throw new MonitorSessionError(409, "monitor is not running");
    runner.update(measureIds, options);
  }

  async deleteTrade(id: string, key: string): Promise<void> {
    const runner = this.runners.get(id);
    if (runner) {
      await runner.deleteTrade(key);
      return;
    }
    this.deps.db.deleteTrade(id, key);
  }

  private async refreshLiveDetail(id: string): Promise<void> {
    const stored = this.deps.db.readSession(id);
    if (!stored?.session.live) return;
    const broker = this.deps.liveBroker ?? defaultLiveBroker;
    const unix = this.deps.now ? this.deps.now() : Math.floor(Date.now() / 1000);
    try {
      const next = await refreshLiveJournal(stored.session, broker, unix, new Map(), { adoptLeftover: false });
      this.deps.db.saveSession(next, {
        status: stored.status,
        stoppedAt: stored.stoppedAt,
        lastBarTime: stored.lastBarTime,
      });
    } catch {
      // Keep the stored journal when MT5 cannot be read.
    }
  }

  /** A database row left running without a runner is not polling. Mark it stopped. */
  private settleIdle(id: string): void {
    if (this.runners.has(id)) return;
    const stored = this.deps.db.readSession(id);
    if (!stored || stored.status !== "running") return;
    this.deps.db.markStopped(id, this.now(), stored.lastBarTime);
  }

  private hasLiveSession(): boolean {
    for (const runner of this.runners.values()) {
      if (runner.snapshot().session?.live) return true;
    }
    return false;
  }

  private async park(id: string, runner: MonitorRunner): Promise<void> {
    const snap = runner.snapshot();
    const last = snap.bars[snap.bars.length - 1];
    try {
      await runner.releaseLive();
    } catch {
      // Keep stopping even if pending orders cannot be cancelled.
    }
    runner.stop();
    await runner.settled();
    this.runners.delete(id);
    this.deps.db.markStopped(id, this.now(), last ? toTimeString(last.time) : null);
  }

  private noteBars(runner: MonitorRunner): void {
    const snap = runner.snapshot();
    const sessionId = snap.session?.id;
    const last = snap.bars[snap.bars.length - 1];
    if (!sessionId || !last) return;
    const time = toTimeString(last.time);
    if (this.lastBar.get(sessionId) === time) return;
    this.lastBar.set(sessionId, time);
    this.deps.db.touchLastBar(sessionId, time);
  }

  private now(): string {
    const unix = this.deps.now ? this.deps.now() : Math.floor(Date.now() / 1000);
    return toTimeString(unix);
  }

  private publish(): void {
    for (const listener of this.listeners) listener();
  }
}

export function createLiveMonitorHub(storeRoot?: string): MonitorSessionHub {
  const db = openMonitorDb(storeRoot);
  db.retireRunning(toTimeString(Math.floor(Date.now() / 1000)));
  let catalog: TradingCatalog | undefined;
  const hub = new MonitorSessionHub({
    db,
    liveBroker: defaultLiveBroker,
    createRunner: () =>
      new MonitorRunner({
        loadSymbolSpec: async (symbol) => {
          catalog ??= await loadTradingCatalog();
          return specFromCatalog(catalog.symbols, symbol);
        },
        fetchSymbolTrade,
        liveBroker: defaultLiveBroker,
        fetchBars: async (query) => {
          const result = await loadBarsForQuery({
            symbol: query.symbol,
            timeframe: query.timeframe,
            ...(query.count !== undefined ? { count: String(query.count) } : {}),
            ...(query.from !== undefined ? { from: String(query.from) } : {}),
            ...(query.to !== undefined ? { to: String(query.to) } : {}),
            ...(query.refresh ? { refresh: "1" } : {}),
          });
          return { data: result.data, source: result.source, meta: result.meta };
        },
        review: reviewMonitorBars,
        writeSession: async (session) => {
          try {
            db.saveSession(session, { status: "running" });
          } catch (err) {
            if (isDuplicateSessionName(err)) {
              throw new MonitorSessionError(409, "session name is already used");
            }
            throw err;
          }
        },
      }),
  });
  void cancelLivePending().catch(() => undefined);
  const shutdown = () => {
    void hub.stopAll();
  };
  process.once("beforeExit", shutdown);
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
  return hub;
}
