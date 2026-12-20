import { EventEmitter } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openMonitorDb } from "../../src/page/monitorDb.js";
import type { MonitorSessionFile } from "../../src/page/monitorJournal.js";
import { handleMonitorHttp } from "../../src/page/monitorMiddleware.js";
import { MonitorRunner, type MonitorBarBatch, type MonitorFetchBars, type MonitorSessionRequest } from "../../src/page/monitorRunner.js";
import { MonitorSessionHub } from "../../src/page/monitorSessions.js";
import type { Bar } from "../../src/types/bars.js";
import type { SetupReport, SetupTrade } from "../../src/utils/setupMeasure.js";

const NOW = 1_000;
const request: MonitorSessionRequest = {
  name: "gold",
  symbol: "XAUUSD",
  timeframe: "M5",
  measureIds: ["measureSecondEntry"],
  options: { entryCount: 1, judges: ["judgeDoji"] },
  startingCapital: 10_000,
  maxRiskRatio: 0.01,
  maxMarginRatio: 0.02,
};

function bar(time: number, close = 9.5): Bar {
  return { time, open: close, high: close, low: close, close };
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
    remainingSize: 0,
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

function runnerFor(options: {
  batches: MonitorBarBatch[];
  review?: (bars: readonly Bar[], measureIds: readonly string[]) => SetupReport[];
  now?: () => number;
  spec?: { code: string; contractSize: number; minLot: number } | null;
}) {
  const writes: MonitorSessionFile[] = [];
  const reviews: Bar[][] = [];
  const queries: Parameters<MonitorFetchBars>[0][] = [];
  let fetchCount = 0;
  const runner = new MonitorRunner({
    intervalMs: 60_000,
    now: options.now ?? (() => NOW),
    createId: () => "session-1",
    fetchBars: async (query) => {
      queries.push(query);
      const batch = options.batches[Math.min(fetchCount, options.batches.length - 1)];
      fetchCount += 1;
      return batch ?? { data: [] };
    },
    review: async (bars, measureIds) => {
      reviews.push(bars.map((item) => ({ ...item })));
      return options.review ? options.review(bars, measureIds) : [];
    },
    writeSession: async (session) => {
      writes.push(structuredClone(session));
    },
    ...(options.spec !== undefined
      ? { loadSymbolSpec: async () => options.spec ?? null }
      : {}),
  });
  return { runner, reviews, writes, queries, fetches: () => fetchCount };
}

async function firstBars(runner: MonitorRunner) {
  const seen = new Promise<void>((resolve) => {
    const unsubscribe = runner.subscribe((snapshot) => {
      if (snapshot.bars.length > 0 && snapshot.status !== "计算中") {
        unsubscribe();
        resolve();
      }
    });
  });
  await runner.start(request);
  await seen;
  return runner;
}

describe("MonitorRunner", () => {
  const open: MonitorRunner[] = [];

  afterEach(() => {
    for (const runner of open.splice(0)) runner.stop();
  });

  it("reviews closed bars and skips the same close", async () => {
    const { runner, reviews, queries } = runnerFor({
      batches: [
        { data: [bar(0), bar(300), bar(900, 1)], source: "mt5" },
        { data: [bar(300), bar(900, 2)], source: "mt5" },
      ],
    });
    open.push(runner);
    await firstBars(runner);
    expect(queries[0]).toMatchObject({ from: 900 - 500 * 300, to: NOW });
    expect(reviews).toHaveLength(1);
    expect(reviews[0]?.map((item) => item.time)).toEqual([0, 300]);
    runner.releaseWait();
    await vi.waitUntil(() => runner.snapshot().bars[2]?.close === 2);
    expect(reviews).toHaveLength(1);
    expect(runner.snapshot().status).toBe("mt5 · 3 根");
  });

  it("freezes the catalog contract and rejects a symbol without one", async () => {
    const { runner, writes } = runnerFor({
      batches: [{ data: [bar(0), bar(300)], source: "mt5" }],
      spec: { code: "XAUUSD", contractSize: 100, minLot: 0.01 },
    });
    open.push(runner);
    await firstBars(runner);
    expect(writes[0]?.contract).toEqual({ contractSize: 100, minLot: 0.01 });
    const missing = runnerFor({
      batches: [{ data: [bar(0)], source: "mt5" }],
      spec: null,
    });
    open.push(missing.runner);
    await expect(missing.runner.start({ ...request, name: "other" })).rejects.toThrow(/contract size/);
  });

  it("keeps the initial measures when the form is changed", async () => {
    const seen: string[][] = [];
    const { runner, reviews } = runnerFor({
      batches: [
        { data: [bar(0), bar(300)], source: "mt5" },
        { data: [bar(0), bar(300), bar(600)], source: "mt5" },
      ],
      review: (_bars, measureIds) => {
        seen.push([...measureIds]);
        return [];
      },
    });
    open.push(runner);
    await firstBars(runner);
    expect(reviews).toHaveLength(1);
    runner.update([], {});
    expect(runner.snapshot().measureIds).toEqual(["measureSecondEntry"]);
    runner.releaseWait();
    await vi.waitUntil(() => reviews.length >= 2);
    expect(seen[1]).toEqual(["measureSecondEntry"]);
    expect(runner.snapshot().options).toEqual({ entryCount: 1, judges: ["judgeDoji"] });
  });

  it("keeps a deleted trade deleted when the scan returns it", async () => {
    const row = trade("2024-01-01T00:05:00Z");
    let reviews = 0;
    const { runner, writes } = runnerFor({
      batches: [
        { data: [bar(0), bar(300)], source: "mt5" },
        { data: [bar(0), bar(300), bar(600)], source: "mt5" },
      ],
      review: () => {
        reviews += 1;
        return [report([row])];
      },
    });
    open.push(runner);
    await firstBars(runner);
    expect(runner.snapshot().journal?.trades).toHaveLength(1);
    await runner.deleteTrade(runner.snapshot().journal!.trades[0]!.key);
    runner.releaseWait();
    await vi.waitUntil(() => reviews >= 2);
    expect(writes.length).toBeGreaterThanOrEqual(1);
    expect(runner.snapshot().journal?.trades).toEqual([]);
    expect(runner.snapshot().journal?.deleted).toHaveLength(1);
  });

  it("books a closed signal from the startup bar after the next bar opens", async () => {
    let now = NOW;
    let scans = 0;
    const { runner } = runnerFor({
      batches: [{ data: [bar(600), bar(900), bar(1200)], source: "mt5" }],
      now: () => now,
      review: () => {
        scans += 1;
        return scans === 1 ? [] : [report([trade("1970-01-01T00:15:00Z")])];
      },
    });
    open.push(runner);
    await firstBars(runner);
    expect(runner.snapshot().journal?.trades).toEqual([]);
    now = 1_300;
    runner.releaseWait();
    await vi.waitUntil(() => scans >= 2);
    expect(runner.snapshot().journal?.trades.map((row) => row.trade.signalTime)).toEqual([
      "1970-01-01T00:15:00Z",
    ]);
    expect(runner.snapshot().session?.detectFrom).toBe("1970-01-01T00:15:00Z");
  });

  it("drops a signal that formed before the detection bar", async () => {
    const { runner } = runnerFor({
      batches: [{ data: [bar(0), bar(300)], source: "mt5" }],
      review: () => [report([trade("1970-01-01T00:00:00Z")])],
    });
    open.push(runner);
    await firstBars(runner);
    expect(runner.snapshot().journal?.trades).toEqual([]);
    expect(runner.snapshot().session?.detectFrom).toBe("1970-01-01T00:15:00Z");
  });
});

const httpHubs: MonitorSessionHub[] = [];
const httpRoots: string[] = [];

async function hubFor(batches: MonitorBarBatch[]) {
  const root = await mkdtemp(path.join(tmpdir(), "monitor-hub-"));
  httpRoots.push(root);
  const db = openMonitorDb(root);
  const queries: Parameters<MonitorFetchBars>[0][] = [];
  let fetchCount = 0;
  let nextId = 0;
  const hub = new MonitorSessionHub({
    db,
    now: () => NOW,
    fetchAccount: async () => ({
      login: 1610136011,
      name: "demo",
      server: "STARTRADERFinancial-Demo",
      balance: 10_000,
      equity: 10_000,
      leverage: 100,
      currency: "USD",
      tradeMode: 0,
      tradeModeName: "demo",
      tradeAllowed: true,
    }),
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
          const batch = batches[Math.min(fetchCount, batches.length - 1)];
          fetchCount += 1;
          return batch ?? { data: [] };
        },
        review: async () => [],
        writeSession: async (session) => {
          db.saveSession(session, { status: "running" });
        },
      }),
  });
  httpHubs.push(hub);
  return { hub, queries };
}

describe("monitor session http", () => {
  afterEach(async () => {
    await Promise.all(httpHubs.splice(0).map((hub) => hub.close()));
    await Promise.all(httpRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
  });

  it("keeps the session running when the stream closes", async () => {
    const { hub, queries } = await hubFor([{ data: [bar(0), bar(300)], source: "mt5" }]);
    const req = new EventEmitter() as IncomingMessage;
    req.method = "POST";
    req.url = "/api/monitor/session";
    const res = jsonResponse();
    const handled = handleMonitorHttp(req, res, { hub });
    req.emit("data", JSON.stringify({ ...request, maxRiskPercent: 1, maxMarginPercent: 2 }));
    req.emit("end");
    await handled;
    const started = res.json() as { id: string; name: string; running: boolean };
    expect(started).toMatchObject({ name: "gold", running: true });

    const listReq = new EventEmitter() as IncomingMessage;
    listReq.method = "GET";
    listReq.url = "/api/monitor/sessions";
    const listRes = jsonResponse();
    await handleMonitorHttp(listReq, listRes, { hub });
    const listed = listRes.json() as {
      sessions: { id: string; name: string; summary: { count: number } }[];
    };
    expect(listed.sessions[0]).toMatchObject({
      id: started.id,
      name: "gold",
      summary: { count: 0 },
    });

    const detailReq = new EventEmitter() as IncomingMessage;
    detailReq.method = "GET";
    detailReq.url = `/api/monitor/sessions/${started.id}`;
    const detailRes = jsonResponse();
    await handleMonitorHttp(detailReq, detailRes, { hub });
    expect(detailRes.json()).toMatchObject({
      id: started.id,
      detectFrom: "1970-01-01T00:15:00Z",
      startingCapital: 10_000,
      maxRiskRatio: 0.01,
      maxMarginRatio: 0.02,
      measureIds: ["measureSecondEntry"],
    });

    const patchReq = new EventEmitter() as IncomingMessage;
    patchReq.method = "PATCH";
    patchReq.url = "/api/monitor/session";
    const patchRes = jsonResponse();
    const patched = handleMonitorHttp(patchReq, patchRes, { hub });
    patchReq.emit("data", JSON.stringify({ id: started.id, measureIds: [] }));
    patchReq.emit("end");
    await patched;
    expect(hub.snapshot().sessions[0]?.measureIds).toEqual(["measureSecondEntry"]);

    const streamReq = new EventEmitter() as IncomingMessage;
    streamReq.method = "GET";
    streamReq.url = "/api/monitor/stream";
    const chunks: string[] = [];
    const streamRes = {
      statusCode: 0,
      writeHead: vi.fn(),
      write: vi.fn((chunk: string) => {
        chunks.push(chunk);
        return true;
      }),
      end: vi.fn(),
      on: vi.fn(),
    } as unknown as ServerResponse;
    handleMonitorHttp(streamReq, streamRes, { hub });
    await vi.waitUntil(() => chunks.some((chunk) => chunk.includes("mt5 · 2 根")));
    streamReq.emit("close");
    expect(hub.snapshot().sessions).toHaveLength(1);
    expect(queries[0]).toMatchObject({ from: 900 - 500 * 300, to: NOW });

    const stopReq = new EventEmitter() as IncomingMessage;
    stopReq.method = "DELETE";
    stopReq.url = `/api/monitor/session?id=${started.id}`;
    const stopRes = jsonResponse();
    const stopped = handleMonitorHttp(stopReq, stopRes, { hub });
    stopReq.emit("end");
    await stopped;
    expect(stopRes.json()).toEqual({ running: false });
    expect(hub.snapshot().sessions).toEqual([]);
    expect(hub.list()[0]).toMatchObject({ id: started.id, status: "stopped" });
  });

  it("deletes a session over http and frees its name", async () => {
    const { hub } = await hubFor([{ data: [bar(0), bar(300)], source: "mt5" }]);
    const req = new EventEmitter() as IncomingMessage;
    req.method = "POST";
    req.url = "/api/monitor/session";
    const res = jsonResponse();
    const handled = handleMonitorHttp(req, res, { hub });
    req.emit("data", JSON.stringify({ ...request, maxRiskPercent: 1, maxMarginPercent: 2 }));
    req.emit("end");
    await handled;
    const started = res.json() as { id: string };

    const deleteReq = new EventEmitter() as IncomingMessage;
    deleteReq.method = "DELETE";
    deleteReq.url = `/api/monitor/sessions/${started.id}`;
    const deleteRes = jsonResponse();
    await handleMonitorHttp(deleteReq, deleteRes, { hub });
    expect(deleteRes.json()).toEqual({ ok: true });
    expect(hub.list()).toEqual([]);
    expect(hub.snapshot().sessions).toEqual([]);

    const againReq = new EventEmitter() as IncomingMessage;
    againReq.method = "POST";
    againReq.url = "/api/monitor/session";
    const againRes = jsonResponse();
    const again = handleMonitorHttp(againReq, againRes, { hub });
    againReq.emit("data", JSON.stringify({ ...request, maxRiskPercent: 1, maxMarginPercent: 2 }));
    againReq.emit("end");
    await again;
    expect(againRes.statusCode).toBe(200);
    expect((againRes.json() as { name: string }).name).toBe("gold");
  });
});

function jsonResponse() {
  let body = "";
  return {
    statusCode: 0,
    setHeader: vi.fn(),
    end: vi.fn((chunk?: string) => {
      body = chunk ?? "";
    }),
    json() {
      return JSON.parse(body) as { running?: boolean; error?: string };
    },
  } as unknown as ServerResponse & { json: () => { running?: boolean; error?: string } };
}
