import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openMonitorDb } from "../../src/page/monitorDb.js";
import { createMonitorSession, MonitorJournalError } from "../../src/page/monitorJournal.js";
import { MonitorSessionError, MonitorRunner, type MonitorFetchBars, type MonitorSessionRequest } from "../../src/page/monitorRunner.js";
import type { LiveBroker } from "../../src/page/liveMonitor.js";
import { MonitorSessionHub } from "../../src/page/monitorSessions.js";
import type { Bar } from "../../src/types/bars.js";
import type { SetupReport, SetupTrade } from "../../src/utils/setupMeasure.js";

const NOW = 1_000;
const hubs: MonitorSessionHub[] = [];
const roots: string[] = [];

afterEach(async () => {
  await Promise.all(hubs.splice(0).map((hub) => hub.close()));
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const request: MonitorSessionRequest = {
  name: "gold",
  symbol: "XAUUSD",
  timeframe: "M5",
  measureIds: ["measureSecondEntry"],
  options: {},
  startingCapital: 10_000,
  maxRiskRatio: 0.01,
  maxMarginRatio: 0.02,
};

const demoAccount = {
  login: 1610136011,
  name: "demo",
  server: "STARTRADERFinancial-Demo",
  balance: 10_000,
  equity: 10_050,
  leverage: 100,
  currency: "USD",
  tradeMode: 0,
  tradeModeName: "demo",
  tradeAllowed: true,
};

describe("MonitorSessionHub", () => {
  it("runs two named sessions, and stopping one leaves the other and its 500-bar window", async () => {
    const queries: Parameters<MonitorFetchBars>[0][] = [];
    const hub = await createHub(queries);
    const first = await hub.start(request);
    const second = await hub.start({ ...request, name: "silver", symbol: "BTCUSD" });
    await vi.waitUntil(() => hub.snapshot().sessions.every((item) => item.bars.length === 2));

    expect(hub.snapshot().sessions.map((item) => item.session?.name)).toEqual(["gold", "silver"]);
    expect(queries.find((query) => query.symbol === "XAUUSD")).toMatchObject({
      from: 900 - 500 * 300,
      to: NOW,
    });
    expect(queries.find((query) => query.symbol === "BTCUSD")).toMatchObject({
      from: 900 - 500 * 300,
      to: NOW,
    });

    await hub.stop(first.id);
    expect(hub.snapshot().sessions.map((item) => item.session?.id)).toEqual([second.id]);
    expect(await hub.detail(first.id)).toMatchObject({ status: "stopped", name: "gold" });
    await expect(hub.start(request)).rejects.toBeInstanceOf(MonitorSessionError);
  });

  it("deletes a running session and frees its name", async () => {
    const hub = await createHub([]);
    const started = await hub.start(request);
    await hub.remove(started.id);
    expect(hub.snapshot().sessions).toEqual([]);
    expect(hub.list()).toEqual([]);
    expect(await hub.detail(started.id)).toBeNull();
    const again = await hub.start(request);
    expect(again.name).toBe("gold");
  });

  it("stops a live session without closing its position", async () => {
    const cancelled: number[] = [];
    const closed: number[] = [];
    let flattened = 0;
    const hub = await createHub([], () => [], demoAccount, {
      listOrders: async () => [
        {
          ticket: 21,
          type: "buy_stop",
          magic: 534801,
          volume: 0.01,
          price_open: 10,
          sl: 8,
          tp: 14,
          symbol: "XAUUSD",
          comment: "pending",
        },
      ],
      cancelOrder: async (ticket) => {
        cancelled.push(ticket);
        return { retcode: 10009, deal: 0, order: ticket, volume: 0, price: 0, comment: "" };
      },
      closePosition: async (ticket) => {
        closed.push(ticket);
        return { retcode: 10009, deal: 0, order: 0, volume: 0, price: 0, comment: "" };
      },
      flattenMagic: async () => {
        flattened += 1;
        return {};
      },
    });
    const started = await hub.start({ ...request, name: "live-keep", live: true });
    await hub.stop(started.id);
    expect(cancelled).toEqual([21]);
    expect(closed).toEqual([]);
    expect(flattened).toBe(0);
    expect((await hub.detail(started.id))?.status).toBe("stopped");
  });

  it("resumes a stopped live session", async () => {
    const hub = await createHub([]);
    const started = await hub.start({ ...request, name: "live-resume", live: true });
    await hub.stop(started.id);
    const resumed = await hub.resume(started.id);
    expect(resumed).toMatchObject({ id: started.id, name: "live-resume", running: true });
    expect(hub.snapshot().sessions.map((item) => item.session?.id)).toEqual([started.id]);
  });

  it("rejects deleting a session that is not stored", async () => {
    const hub = await createHub([]);
    await expect(hub.remove("missing-session")).rejects.toBeInstanceOf(MonitorJournalError);
  });

  it("starts with the MT5 balance and allows only one live session", async () => {
    const hub = await createHub([]);
    const paper = await hub.start(request);
    expect((await hub.detail(paper.id))?.startingCapital).toBe(10_000);
    const live = await hub.start({ ...request, name: "live-gold", live: true });
    expect((await hub.detail(live.id))?.live).toBe(true);
    await expect(hub.start({ ...request, name: "live-two", live: true })).rejects.toMatchObject({
      status: 409,
    });
  });

  it("refuses a live session when the account is not the demo login", async () => {
    const hub = await createHub([], () => [], {
      ...demoAccount,
      login: 1,
    });
    await expect(hub.start({ ...request, live: true })).rejects.toMatchObject({ status: 400 });
  });

  it("marks a database running row stopped when this hub is not polling it", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "monitor-sessions-"));
    roots.push(root);
    const db = openMonitorDb(root);
    db.saveSession(
      {
        ...createMonitorSession({
          id: "session-idle",
          name: "idle-live",
          startedAt: "2024-01-01T00:00:00Z",
          symbol: "XAUUSD",
          timeframe: "M5",
          startingCapital: 10_000,
          maxRiskRatio: 0.01,
          live: true,
          detectFrom: "2024-01-02T00:00:00Z",
          measureIds: ["measureSecondEntry"],
          options: {},
        }),
      },
      { status: "running", lastBarTime: "2024-01-02T00:10:00Z" },
    );
    const hub = new MonitorSessionHub({
      db,
      now: () => NOW,
      liveBroker: {
        fetchAccount: async () => demoAccount,
        fetchSymbolTrade: async () => ({ name: "XAUUSD", volumeMin: 0.01, volumeStep: 0.01, volumeMax: 50 }),
        fetchTick: async () => ({ bid: 1, ask: 1 }),
        listOrders: async () => [],
        placeOrder: async () => ({ retcode: 10009, deal: 0, order: 1, volume: 0.01, price: 0, comment: "" }),
        cancelOrder: async () => ({ retcode: 10009, deal: 0, order: 1, volume: 0, price: 0, comment: "" }),
        listPositions: async () => [],
        modifyPosition: async () => ({ retcode: 10009, deal: 0, order: 0, volume: 0, price: 0, comment: "" }),
        closePosition: async () => ({ retcode: 10009, deal: 0, order: 0, volume: 0, price: 0, comment: "" }),
        listDeals: async () => [],
        flattenMagic: async () => ({}),
      },
      createRunner: () => {
        throw new Error("runner should stay idle");
      },
    });
    hubs.push(hub);

    expect(hub.list()).toEqual([expect.objectContaining({ id: "session-idle", status: "stopped" })]);
    expect((await hub.detail("session-idle"))?.status).toBe("stopped");
    await hub.stop("session-idle");
    expect((await hub.detail("session-idle"))?.status).toBe("stopped");
    expect(hub.snapshot().sessions).toEqual([]);
  });

  it("deletes a trade from the named session", async () => {
    const hub = await createHub([], () => [report([trade("2024-01-01T00:05:00Z")])]);
    const started = await hub.start(request);
    await vi.waitUntil(() => (hub.snapshot().sessions[0]?.journal?.trades.length ?? 0) === 1);
    const key = hub.snapshot().sessions[0]!.journal!.trades[0]!.key;
    await hub.deleteTrade(started.id, key);
    expect((await hub.detail(started.id))?.journal.trades).toEqual([]);
    expect((await hub.detail(started.id))?.journal.deleted).toEqual([key]);
  });
});

async function createHub(
  queries: Parameters<MonitorFetchBars>[0][],
  review: () => SetupReport[] = () => [],
  account: typeof demoAccount = demoAccount,
  broker: Partial<LiveBroker> = {},
): Promise<MonitorSessionHub> {
  const root = await mkdtemp(path.join(tmpdir(), "monitor-sessions-"));
  roots.push(root);
  const db = openMonitorDb(root);
  let nextId = 0;
  const liveBroker = {
    fetchAccount: async () => account,
    fetchSymbolTrade: async () => ({ name: "XAUUSD", volumeMin: 0.01, volumeStep: 0.01, volumeMax: 50 }),
    fetchTick: async () => ({ bid: 1, ask: 1 }),
    listOrders: async () => [],
    placeOrder: async () => ({ retcode: 10009, deal: 0, order: 1, volume: 0.01, price: 0, comment: "" }),
    cancelOrder: async () => ({ retcode: 10009, deal: 0, order: 1, volume: 0, price: 0, comment: "" }),
    listPositions: async () => [],
    modifyPosition: async () => ({ retcode: 10009, deal: 0, order: 0, volume: 0, price: 0, comment: "" }),
    closePosition: async () => ({ retcode: 10009, deal: 0, order: 0, volume: 0, price: 0, comment: "" }),
    listDeals: async () => [],
    flattenMagic: async () => ({}),
    ...broker,
  };
  const hub = new MonitorSessionHub({
    db,
    now: () => NOW,
    fetchAccount: async () => account,
    liveBroker,
    createRunner: () =>
      new MonitorRunner({
        intervalMs: 60_000,
        now: () => NOW,
        createId: () => {
          nextId += 1;
          return `session-${nextId}`;
        },
        fetchBars: async (query) => {
          queries.push(query);
          return { data: [bar(0), bar(300)], source: "mt5" };
        },
        review: async () => review(),
        liveBroker,
        fetchSymbolTrade: async () => ({ name: "XAUUSD", volumeMin: 0.01, volumeStep: 0.01, volumeMax: 50 }),
        writeSession: async (session) => {
          db.saveSession(session, { status: "running" });
        },
      }),
  });
  hubs.push(hub);
  return hub;
}

function bar(time: number): Bar {
  return { time, open: 9.5, high: 9.6, low: 9.4, close: 9.5 };
}

function trade(signalTime: string): SetupTrade {
  return {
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
    outcome: "unfilled",
    range: { start: signalTime },
    revisions: [],
    sizeMarks: [],
    workingOrders: [],
    activeStop: 8,
    activeTarget: 14,
    remainingSize: 1,
  };
}

function report(rows: SetupTrade[]): SetupReport {
  return {
    functionId: "measureSecondEntry",
    trades: rows,
    invalid: [],
    stats: {
      count: rows.length,
      filled: 0,
      wins: 0,
      losses: 0,
      open: 0,
      unfilled: rows.length,
      winRate: null,
      avgRewardRisk: null,
    },
    byBasis: {},
  };
}
