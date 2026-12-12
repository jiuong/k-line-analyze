import { EventEmitter } from "node:events";
import type { IncomingMessage, ServerResponse } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { emptyMonitorJournal, type MonitorJournalFile } from "../../src/page/monitorJournal.js";
import { handleMonitorHttp } from "../../src/page/monitorMiddleware.js";
import { MonitorRunner, type MonitorBarBatch, type MonitorSessionRequest } from "../../src/page/monitorRunner.js";
import type { Bar } from "../../src/types/bars.js";
import type { SetupReport, SetupTrade } from "../../src/utils/setupMeasure.js";

const NOW = 1_000;
const request: MonitorSessionRequest = {
  symbol: "XAUUSD",
  timeframe: "M5",
  measureIds: ["measureSecondEntry"],
  options: { entryCount: 1, judges: ["judgeDoji"] },
};

function bar(time: number, close = 1): Bar {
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
  journal?: MonitorJournalFile;
  review?: (bars: readonly Bar[]) => SetupReport[];
}) {
  const writes: MonitorJournalFile[] = [];
  const reviews: Bar[][] = [];
  let fetchCount = 0;
  const runner = new MonitorRunner({
    intervalMs: 60_000,
    now: () => NOW,
    fetchBars: async (query) => {
      const batch = options.batches[Math.min(fetchCount, options.batches.length - 1)];
      fetchCount += 1;
      if (query.from !== undefined) {
        return { data: [bar(query.from, 5)] };
      }
      return batch ?? { data: [] };
    },
    review: async (bars) => {
      reviews.push(bars.map((item) => ({ ...item })));
      return options.review ? options.review(bars) : [];
    },
    readJournal: async () => options.journal ?? emptyMonitorJournal("XAUUSD", "M5"),
    writeJournal: async (journal) => {
      writes.push(structuredClone(journal));
    },
  });
  return { runner, reviews, writes, fetches: () => fetchCount };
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
    const { runner, reviews } = runnerFor({
      batches: [
        { data: [bar(0), bar(300), bar(900, 1)], source: "mt5" },
        { data: [bar(300), bar(900, 2)], source: "mt5" },
      ],
    });
    open.push(runner);
    await firstBars(runner);
    expect(reviews).toHaveLength(1);
    expect(reviews[0]?.map((item) => item.time)).toEqual([0, 300]);
    runner.releaseWait();
    await vi.waitUntil(() => runner.snapshot().bars[2]?.close === 2);
    expect(reviews).toHaveLength(1);
    expect(runner.snapshot().status).toBe("mt5 · 3 根");
  });

  it("fetches again when the checked measures change and does not review an empty list", async () => {
    const { runner, reviews, fetches } = runnerFor({
      batches: [{ data: [bar(0), bar(300)], source: "mt5" }],
    });
    open.push(runner);
    await firstBars(runner);
    expect(reviews).toHaveLength(1);
    runner.update([], {});
    runner.releaseWait();
    await vi.waitUntil(() => fetches() >= 2);
    expect(reviews).toHaveLength(1);
    expect(runner.snapshot().measureIds).toEqual([]);
  });

  it("keeps a deleted trade deleted when the scan returns it", async () => {
    const row = trade("2024-01-01T00:05:00Z");
    let reviews = 0;
    const { runner, writes } = runnerFor({
      batches: [{ data: [bar(0), bar(300)], source: "mt5" }],
      review: () => {
        reviews += 1;
        return [report([row])];
      },
    });
    open.push(runner);
    await firstBars(runner);
    expect(runner.snapshot().journal?.trades).toHaveLength(1);
    await runner.deleteTrade(runner.snapshot().journal!.trades[0]!.key);
    runner.update(["measureSecondEntry"], { entryCount: 2, judges: ["judgeClimax"] });
    runner.releaseWait();
    await vi.waitUntil(() => reviews >= 2);
    expect(writes.length).toBeGreaterThanOrEqual(1);
    expect(runner.snapshot().journal?.trades).toEqual([]);
    expect(runner.snapshot().journal?.deleted).toHaveLength(1);
  });

  it("backfills bars older than the latest fetch", async () => {
    const journal = emptyMonitorJournal("XAUUSD", "M5");
    journal.trades = [
      {
        key: "measureSecondEntry|high1|1970-01-01T00:00:10Z|up",
        functionId: "measureSecondEntry",
        trade: trade("1970-01-01T00:00:10Z"),
      },
    ];
    const seenFrom: number[] = [];
    const runner = new MonitorRunner({
      intervalMs: 60_000,
      now: () => NOW,
      fetchBars: async (query) => {
        if (query.from !== undefined) {
          seenFrom.push(query.from);
          return { data: [bar(query.from)], source: "mt5" };
        }
        return { data: [bar(300), bar(900)], source: "mt5" };
      },
      review: async () => [],
      readJournal: async () => journal,
      writeJournal: async () => undefined,
    });
    open.push(runner);
    await firstBars(runner);
    expect(seenFrom).toEqual([10]);
    expect(runner.snapshot().bars[0]?.time).toBe(10);
  });
});

describe("monitor session http", () => {
  const open: MonitorRunner[] = [];

  afterEach(() => {
    for (const runner of open.splice(0)) runner.stop();
  });

  it("pushes a snapshot and stops without dropping the loop on stream close", async () => {
    const { runner } = runnerFor({
      batches: [{ data: [bar(0), bar(300)], source: "mt5" }],
    });
    open.push(runner);
    const req = new EventEmitter() as IncomingMessage;
    req.method = "POST";
    req.url = "/api/monitor/session";
    const res = jsonResponse();
    const handled = handleMonitorHttp(req, res, { runner });
    req.emit("data", JSON.stringify(request));
    req.emit("end");
    await handled;
    expect(res.json()).toEqual({ running: true });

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
    handleMonitorHttp(streamReq, streamRes, { runner });
    await vi.waitUntil(() => chunks.some((chunk) => chunk.includes("mt5 · 2 根")));

    const stopReq = new EventEmitter() as IncomingMessage;
    stopReq.method = "DELETE";
    stopReq.url = "/api/monitor/session";
    const stopRes = jsonResponse();
    const stopped = handleMonitorHttp(stopReq, stopRes, { runner });
    stopReq.emit("end");
    await stopped;
    expect(stopRes.json()).toEqual({ running: false });
    expect(chunks.some((chunk) => chunk.includes("已停止"))).toBe(true);
    streamReq.emit("close");
    expect(runner.snapshot().running).toBe(false);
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
