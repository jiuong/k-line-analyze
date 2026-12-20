import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openMonitorDb, type MonitorDb } from "../../src/page/monitorDb.js";
import {
  applyMonitorScans,
  createMonitorSession,
  monitorSummary,
  sessionEquity,
  sessionToJournal,
  type MonitorSessionFile,
} from "../../src/page/monitorJournal.js";
import type { SetupReport, SetupTrade } from "../../src/utils/setupMeasure.js";

const dbs: MonitorDb[] = [];
const roots: string[] = [];

afterEach(async () => {
  for (const db of dbs.splice(0)) db.close();
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function tempDb(): Promise<MonitorDb> {
  const root = await mkdtemp(path.join(tmpdir(), "monitor-db-"));
  roots.push(root);
  const db = openMonitorDb(root);
  dbs.push(db);
  return db;
}

describe("monitor db", () => {
  it("stores the session, its trades, and the same summary the journal computes", async () => {
    const db = await tempDb();
    const booked = withWin(emptySession("session-1", "gold"));
    db.saveSession(booked, { status: "running", lastBarTime: "2024-01-02T00:10:00Z" });

    const summary = monitorSummary(sessionToJournal(booked));
    expect(db.list()).toEqual([
      expect.objectContaining({
        id: "session-1",
        name: "gold",
        status: "running",
        summary: { ...summary, equity: sessionEquity(booked) },
      }),
    ]);
    const detail = db.detail("session-1");
    expect(detail?.journal.trades).toHaveLength(1);
    expect(detail?.lastBarTime).toBe("2024-01-02T00:10:00Z");
    expect(detail?.summary).toEqual({ ...summary, equity: sessionEquity(booked) });
  });

  it("keeps a stopped session and rejects a reused name", async () => {
    const db = await tempDb();
    db.saveSession(emptySession("session-1", "gold"), { status: "running" });
    db.retireRunning("2024-01-03T00:00:00Z");
    expect(db.list()[0]).toMatchObject({ name: "gold", status: "stopped" });
    expect(db.hasName("gold")).toBe(true);
    expect(() => db.saveSession(emptySession("session-2", "gold"), { status: "running" })).toThrow(
      /UNIQUE/,
    );
  });

  it("does not let a later running write revive a stopped session", async () => {
    const db = await tempDb();
    db.saveSession(emptySession("session-1", "gold"), { status: "running", lastBarTime: "2024-01-02T00:10:00Z" });
    db.retireRunning("2024-01-03T00:00:00Z");
    db.saveSession(emptySession("session-1", "gold"), { status: "running" });
    db.touchLastBar("session-1", "2024-01-02T00:15:00Z");
    expect(db.detail("session-1")).toMatchObject({
      status: "stopped",
      lastBarTime: "2024-01-02T00:10:00Z",
    });
  });

  it("removes a session, its trades, and frees the name", async () => {
    const db = await tempDb();
    const booked = withWin(emptySession("session-1", "gold"));
    db.saveSession(booked, { status: "stopped", stoppedAt: "2024-01-03T00:00:00Z" });
    db.saveSession(emptySession("session-2", "silver"), { status: "stopped" });
    db.removeSession("session-1");
    expect(db.detail("session-1")).toBeNull();
    expect(db.hasName("gold")).toBe(false);
    expect(db.list().map((item) => item.name)).toEqual(["silver"]);
    db.saveSession(emptySession("session-3", "gold"), { status: "running" });
    expect(db.hasName("gold")).toBe(true);
  });

  it("removes a trade and rewrites the stored summary", async () => {
    const db = await tempDb();
    const booked = withWin(emptySession("session-1", "gold"));
    db.saveSession(booked, { status: "stopped", stoppedAt: "2024-01-03T00:00:00Z" });
    const key = booked.trades[0]!.key;
    db.deleteTrade("session-1", key);
    const detail = db.detail("session-1");
    expect(detail?.journal.trades).toEqual([]);
    expect(detail?.journal.deleted).toEqual([key]);
    expect(detail?.status).toBe("stopped");
    expect(detail?.summary.count).toBe(0);
    expect(detail?.summary.equity).toBe(10_000);
  });

  it("keeps the frozen contract and point value", async () => {
    const db = await tempDb();
    const session = emptySession("session-1", "gold");
    session.contract = { contractSize: 100, minLot: 0.01 };
    session.startingCapital = 1000;
    session.maxRiskRatio = 0.04;
    const booked = withWin(session);
    db.saveSession(booked, { status: "stopped", stoppedAt: "2024-01-03T00:00:00Z" });
    const stored = db.readSession("session-1");
    expect(stored?.session.contract).toEqual({ contractSize: 100, minLot: 0.01 });
    expect(stored?.session.trades[0]?.quotePerPoint).toBe(100);
    expect(stored?.session.trades[0]?.positionSize).toBe(0.2);
    expect(stored?.session.maxMarginRatio).toBeUndefined();
  });

  it("stores the margin ratio", async () => {
    const db = await tempDb();
    const session = emptySession("session-1", "gold");
    session.maxMarginRatio = 0.02;
    db.saveSession(session, { status: "stopped", stoppedAt: "2024-01-03T00:00:00Z" });
    expect(db.readSession("session-1")?.session.maxMarginRatio).toBe(0.02);
    expect(db.detail("session-1")?.maxMarginRatio).toBe(0.02);
  });
});

function emptySession(id: string, name: string): MonitorSessionFile {
  return createMonitorSession({
    id,
    name,
    startedAt: "2024-01-01T00:00:00Z",
    symbol: "XAUUSD",
    timeframe: "M5",
    startingCapital: 10_000,
    maxRiskRatio: 0.01,
    detectFrom: "2024-01-02T00:00:00Z",
    measureIds: ["measureSecondEntry"],
    options: { judges: ["judgeDoji"] },
  });
}

function withWin(session: MonitorSessionFile): MonitorSessionFile {
  const signalTime = "2024-01-02T00:05:00Z";
  const trade: SetupTrade = {
    basis: "high1",
    direction: "up",
    signalTime,
    signalPrice: 10,
    entry: 10,
    stop: 8,
    target: 14,
    risk: 2,
    reward: 4,
    rewardRisk: 2,
    maxRewardRisk: null,
    outcome: "win",
    range: { start: signalTime },
    revisions: [],
    sizeMarks: [],
    workingOrders: [],
    activeStop: 8,
    activeTarget: 14,
    remainingSize: 0,
    exit: { time: signalTime, price: 14 },
  };
  const report: SetupReport = {
    functionId: "measureSecondEntry",
    trades: [trade],
    invalid: [],
    stats: {
      count: 1,
      filled: 1,
      wins: 1,
      losses: 0,
      open: 0,
      unfilled: 0,
      winRate: 1,
      avgRewardRisk: 2,
    },
    byBasis: {},
  };
  return applyMonitorScans(session, {
    currentFrom: session.detectFrom,
    current: {
      measureIds: ["measureSecondEntry"],
      options: { judges: ["judgeDoji"] },
      reports: [report],
    },
    frozen: [],
  });
}
