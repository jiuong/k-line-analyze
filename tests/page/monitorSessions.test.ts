import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openMonitorDb } from "../../src/page/monitorDb.js";
import { MonitorJournalError } from "../../src/page/monitorJournal.js";
import { MonitorSessionError, MonitorRunner, type MonitorFetchBars, type MonitorSessionRequest } from "../../src/page/monitorRunner.js";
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
    expect(hub.detail(first.id)).toMatchObject({ status: "stopped", name: "gold" });
    await expect(hub.start(request)).rejects.toBeInstanceOf(MonitorSessionError);
  });

  it("deletes a running session and frees its name", async () => {
    const hub = await createHub([]);
    const started = await hub.start(request);
    await hub.remove(started.id);
    expect(hub.snapshot().sessions).toEqual([]);
    expect(hub.list()).toEqual([]);
    expect(hub.detail(started.id)).toBeNull();
    const again = await hub.start(request);
    expect(again.name).toBe("gold");
  });

  it("rejects deleting a session that is not stored", async () => {
    const hub = await createHub([]);
    await expect(hub.remove("missing-session")).rejects.toBeInstanceOf(MonitorJournalError);
  });

  it("deletes a trade from the named session", async () => {
    const hub = await createHub([], () => [report([trade("2024-01-01T00:05:00Z")])]);
    const started = await hub.start(request);
    await vi.waitUntil(() => (hub.snapshot().sessions[0]?.journal?.trades.length ?? 0) === 1);
    const key = hub.snapshot().sessions[0]!.journal!.trades[0]!.key;
    await hub.deleteTrade(started.id, key);
    expect(hub.detail(started.id)?.journal.trades).toEqual([]);
    expect(hub.detail(started.id)?.journal.deleted).toEqual([key]);
  });
});

async function createHub(
  queries: Parameters<MonitorFetchBars>[0][],
  review: () => SetupReport[] = () => [],
): Promise<MonitorSessionHub> {
  const root = await mkdtemp(path.join(tmpdir(), "monitor-sessions-"));
  roots.push(root);
  const db = openMonitorDb(root);
  let nextId = 0;
  const hub = new MonitorSessionHub({
    db,
    now: () => NOW,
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
        writeSession: async (session) => {
          db.saveSession(session, { status: "running" });
        },
      }),
  });
  hubs.push(hub);
  return hub;
}

function bar(time: number): Bar {
  return { time, open: 1, high: 1, low: 1, close: 1 };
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
