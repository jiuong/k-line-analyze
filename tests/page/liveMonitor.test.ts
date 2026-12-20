import { describe, expect, it, vi } from "vitest";
import { createMonitorSession } from "../../src/page/monitorJournal.js";
import {
  applyLiveJudgeScan,
  detectArmedSetups,
  refreshLiveJournal,
  syncLiveSession,
  type LiveBroker,
  type LiveTicket,
} from "../../src/page/liveMonitor.js";
import { MONITOR_MAGIC, tradeComment } from "../../src/page/mt5Demo.js";
import type { Bar } from "../../src/types/bars.js";
import type { SetupReport, SetupTrade } from "../../src/utils/setupMeasure.js";
import { toTimeString } from "../../src/utils/time.js";

function trade(signalTime: string, outcome: SetupTrade["outcome"] = "unfilled"): SetupTrade {
  return {
    basis: "high2",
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
    outcome,
    range: { start: signalTime },
    revisions: [],
    sizeMarks: [],
    workingOrders: [],
    activeStop: 8,
    activeTarget: 14,
    remainingSize: outcome === "open" ? 1 : 0,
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

function session() {
  return createMonitorSession({
    id: "session-1",
    name: "gold",
    startedAt: "2024-01-01T00:00:00Z",
    symbol: "XAUUSD",
    timeframe: "M5",
    startingCapital: 10_000,
    maxRiskRatio: 0.02,
    maxMarginRatio: 0.5,
    contract: { contractSize: 100, minLot: 0.01, lotStep: 0.01 },
    live: true,
    detectFrom: "2024-01-01T00:00:00Z",
    measureIds: ["measureSecondEntry"],
    options: { entryCount: 2 },
  });
}

function broker(overrides: Partial<LiveBroker> = {}): LiveBroker {
  return {
    fetchAccount: async () => ({
      login: 1610136011,
      name: "demo",
      server: "STARTRADERFinancial-Demo",
      balance: 10_000,
      equity: 10_200,
      leverage: 100,
      currency: "USD",
      tradeMode: 0,
      tradeModeName: "demo",
      tradeAllowed: true,
    }),
    fetchSymbolTrade: async () => ({ name: "XAUUSD", volumeMin: 0.01, volumeStep: 0.01, volumeMax: 100 }),
    fetchTick: async () => ({ bid: 9.9, ask: 10.1 }),
    listOrders: async () => [],
    placeOrder: async () => ({ retcode: 10009, deal: 0, order: 11, volume: 0.01, price: 10, comment: "" }),
    cancelOrder: async () => ({ retcode: 10009, deal: 0, order: 11, volume: 0, price: 0, comment: "" }),
    listPositions: async () => [],
    modifyPosition: async () => ({ retcode: 10009, deal: 0, order: 0, volume: 0, price: 0, comment: "" }),
    closePosition: async () => ({ retcode: 10009, deal: 0, order: 0, volume: 0, price: 0, comment: "" }),
    listDeals: async () => [],
    flattenMagic: async () => ({}),
    ...overrides,
  };
}

describe("liveMonitor", () => {
  it("copies judge levels onto an open live trade and leaves the fill alone", () => {
    const book = session();
    const open = trade("2024-01-01T00:05:00Z", "open");
    book.trades.push({
      key: "measureSecondEntry|high2|2024-01-01T00:05:00Z|up",
      functionId: "measureSecondEntry",
      trade: open,
    });
    const judged = { ...open, activeStop: 9, activeTarget: 13, remainingSize: 0.5 };
    const next = applyLiveJudgeScan(book, [report([judged])]);
    expect(next.trades[0]?.trade.activeStop).toBe(9);
    expect(next.trades[0]?.trade.remainingSize).toBe(0.5);
    expect(next.trades[0]?.trade.outcome).toBe("open");
  });

  it("arms a setup from a synthetic break of the last closed bar", async () => {
    const closed: Bar[] = [
      { time: 1_704_067_200, open: 9, high: 9.5, low: 8.5, close: 9 },
      { time: 1_704_067_500, open: 9, high: 9.8, low: 8.8, close: 9.2 },
    ];
    const entryTime = toTimeString(1_704_067_800);
    const armed = await detectArmedSetups({
      closed,
      timeframe: "M5",
      measureIds: ["measureFailedBreakout"],
      options: {},
      detectFrom: "2024-01-01T00:00:00Z",
      currentFrom: "2024-01-01T00:00:00Z",
      review: async (bars) => {
        const last = bars[bars.length - 1]!;
        const rows = last.time !== 1_704_067_800 || last.high <= 9.8 ? [] : [trade(entryTime)];
        return [{ ...report(rows), functionId: "measureFailedBreakout" }];
      },
    });
    expect(armed).toHaveLength(1);
    expect(armed[0]?.trade.signalTime).toBe(entryTime);
    expect(armed[0]?.trade.outcome).toBe("unfilled");
  });

  it("places a buy stop after the signal bar and cancels it when the entry bar expires", async () => {
    const book = session();
    const entryTime = "2024-01-01T00:10:00Z";
    const placed: unknown[] = [];
    const cancelled: number[] = [];
    const tickets = new Map<string, LiveTicket>();
    const live = broker({
      placeOrder: async (input) => {
        placed.push(input);
        return { retcode: 10009, deal: 0, order: 21, volume: input.volume, price: input.price ?? 0, comment: "" };
      },
      cancelOrder: async (ticket) => {
        cancelled.push(ticket);
        return { retcode: 10009, deal: 0, order: ticket, volume: 0, price: 0, comment: "" };
      },
      listOrders: async () =>
        placed.length === 0 || cancelled.length > 0
          ? []
          : [
              {
                ticket: 21,
                type: "buy_stop",
                magic: MONITOR_MAGIC,
                volume: 0.1,
                price_open: 10,
                sl: 8,
                tp: 14,
                symbol: "XAUUSD",
                comment: tradeComment(book.id, `measureSecondEntry|high2|${entryTime}|up`),
              },
            ],
    });
    const hung = await syncLiveSession({
      session: book,
      closed: [{ time: 1_704_067_500, open: 9, high: 9.8, low: 8.8, close: 9.2 }],
      armed: [{ functionId: "measureSecondEntry", trade: trade(entryTime) }],
      tickets,
      broker: live,
      now: 1_704_067_500,
    });
    expect(placed[0]).toMatchObject({ type: "buy_stop", price: 10, sl: 8, tp: 14, magic: MONITOR_MAGIC });
    expect(hung.trades[0]?.trade.outcome).toBe("unfilled");
    expect(hung.liveEquity).toBe(10_200);

    const expired = await syncLiveSession({
      session: hung,
      closed: [
        { time: 1_704_067_500, open: 9, high: 9.8, low: 8.8, close: 9.2 },
        { time: 1_704_067_800, open: 9.2, high: 9.4, low: 9, close: 9.1 },
      ],
      armed: [],
      tickets,
      broker: live,
      now: 1_704_067_800,
    });
    expect(cancelled).toEqual([21]);
    expect(expired.trades[0]?.trade.outcome).toBe("unfilled");
  });

  it("moves the same live stop when the pullback continues to the next bar", async () => {
    const book = session();
    const firstTime = "2024-01-01T00:10:00Z";
    const nextTime = "2024-01-01T00:15:00Z";
    const placed: { price?: number; comment?: string }[] = [];
    const cancelled: number[] = [];
    const tickets = new Map<string, LiveTicket>();
    let current:
      | {
          ticket: number;
          type: string;
          magic: number;
          volume: number;
          price_open: number;
          sl: number;
          tp: number;
          symbol: string;
          comment: string;
        }
      | undefined;
    const live = broker({
      placeOrder: async (input) => {
        placed.push(input);
        const ticket = 20 + placed.length;
        current = {
          ticket,
          type: "buy_stop",
          magic: MONITOR_MAGIC,
          volume: input.volume,
          price_open: input.price ?? 0,
          sl: input.sl ?? 8,
          tp: input.tp ?? 14,
          symbol: "XAUUSD",
          comment: input.comment ?? "",
        };
        return { retcode: 10009, deal: 0, order: ticket, volume: input.volume, price: input.price ?? 0, comment: "" };
      },
      cancelOrder: async (ticket) => {
        cancelled.push(ticket);
        if (current?.ticket === ticket) current = undefined;
        return { retcode: 10009, deal: 0, order: ticket, volume: 0, price: 0, comment: "" };
      },
      listOrders: async () => (current ? [current] : []),
    });
    const hung = await syncLiveSession({
      session: book,
      closed: [{ time: 1_704_067_500, open: 9, high: 9.8, low: 8.8, close: 9.2 }],
      armed: [{ functionId: "measureSecondEntry", trade: trade(firstTime) }],
      tickets,
      broker: live,
      now: 1_704_067_500,
    });
    const rolled = await syncLiveSession({
      session: hung,
      closed: [
        { time: 1_704_067_500, open: 9, high: 9.8, low: 8.8, close: 9.2 },
        { time: 1_704_067_800, open: 9.2, high: 9.4, low: 9, close: 9.1 },
      ],
      armed: [{ functionId: "measureSecondEntry", trade: { ...trade(nextTime), entry: 9.4, signalPrice: 9.4 } }],
      tickets,
      broker: live,
      now: 1_704_067_800,
    });
    expect(cancelled).toEqual([21]);
    expect(placed).toHaveLength(2);
    expect(placed[1]).toMatchObject({ type: "buy_stop", price: 9.4 });
    expect(rolled.trades).toHaveLength(1);
    expect(rolled.trades[0]?.trade).toMatchObject({ signalTime: nextTime, entry: 9.4, outcome: "unfilled" });
  });

  it("does not chase a signal after price already passed the entry", async () => {
    const book = session();
    const signalTime = "2024-01-01T00:10:00Z";
    const placed: unknown[] = [];
    const next = await syncLiveSession({
      session: book,
      closed: [{ time: 1_704_068_100, open: 11, high: 12.2, low: 10.8, close: 12 }],
      armed: [],
      reports: [report([trade(signalTime, "open")])],
      tickets: new Map(),
      broker: broker({
        fetchTick: async () => ({ bid: 11.9, ask: 12 }),
        placeOrder: async (input) => {
          placed.push(input);
          return { retcode: 10009, deal: 1, order: 31, volume: input.volume, price: 12, comment: "" };
        },
      }),
      now: 1_704_068_100,
    });
    expect(placed).toEqual([]);
    expect(next.trades).toEqual([]);
  });

  it("marks a fill from the MT5 position and a close from deals", async () => {
    const book = session();
    const entryTime = "2024-01-01T00:10:00Z";
    const key = `measureSecondEntry|high2|${entryTime}|up`;
    const comment = tradeComment(book.id, key);
    book.trades.push({
      key,
      functionId: "measureSecondEntry",
      positionSize: 0.1,
      quotePerPoint: 100,
      trade: trade(entryTime),
    });
    const tickets = new Map<string, LiveTicket>([[key, { order: 21 }]]);
    const filled = await syncLiveSession({
      session: book,
      closed: [{ time: 1_704_067_800, open: 10, high: 10.2, low: 9.9, close: 10.1 }],
      armed: [],
      tickets,
      broker: broker({
        listPositions: async () => [
          {
            ticket: 77,
            type: "buy",
            magic: MONITOR_MAGIC,
            volume: 0.1,
            price_open: 10.05,
            sl: 8,
            tp: 14,
            profit: 5,
            symbol: "XAUUSD",
            comment,
          },
        ],
      }),
      now: 1_704_067_800,
    });
    expect(filled.trades[0]?.trade.outcome).toBe("open");
    expect(filled.trades[0]?.trade.entry).toBe(10.05);
    expect(filled.events.some((event) => event.kind === "entry")).toBe(true);

    const closed = await syncLiveSession({
      session: filled,
      closed: [{ time: 1_704_068_100, open: 10.1, high: 14, low: 10, close: 13.8 }],
      armed: [],
      tickets,
      broker: broker({
        listDeals: async () => [
          {
            ticket: 90,
            order: 21,
            time: 1_704_068_100,
            type: "sell",
            entry: 1,
            magic: MONITOR_MAGIC,
            position_id: 77,
            volume: 0.1,
            price: 14,
            profit: 39.5,
            symbol: "XAUUSD",
            comment,
          },
        ],
      }),
      now: 1_704_068_100,
    });
    expect(closed.trades[0]?.trade.outcome).toBe("win");
    expect(closed.trades[0]?.brokerPnl).toBe(39.5);
    expect(closed.trades[0]?.trade.exit?.price).toBe(14);
  });

  it("keeps a live trade open until MT5 deals arrive", async () => {
    const book = session();
    const entryTime = "2024-01-01T00:10:00Z";
    const key = `measureSecondEntry|high2|${entryTime}|up`;
    book.trades.push({
      key,
      functionId: "measureSecondEntry",
      positionSize: 0.1,
      quotePerPoint: 100,
      trade: trade(entryTime, "open"),
    });
    const next = await syncLiveSession({
      session: book,
      closed: [{ time: 1_704_068_100, open: 10, high: 11, low: 9.5, close: 10.5 }],
      armed: [],
      tickets: new Map([[key, { position: 77 }]]),
      broker: broker(),
      now: 1_704_068_100,
    });
    expect(next.trades[0]?.trade.outcome).toBe("open");
    expect(next.trades[0]?.brokerPnl).toBeUndefined();
  });

  it("repairs a live close from later MT5 deals", async () => {
    const book = session();
    const entryTime = "2024-01-01T00:10:00Z";
    const key = `measureSecondEntry|high2|${entryTime}|up`;
    const comment = tradeComment(book.id, key);
    const closed = trade(entryTime, "loss");
    book.trades.push({
      key,
      functionId: "measureSecondEntry",
      positionSize: 0.1,
      quotePerPoint: 100,
      brokerPnl: 0,
      trade: closed,
    });
    const next = await syncLiveSession({
      session: book,
      closed: [{ time: 1_704_068_100, open: 10.1, high: 14, low: 10, close: 13.8 }],
      armed: [],
      tickets: new Map(),
      broker: broker({
        listDeals: async () => [
          {
            ticket: 80,
            order: 21,
            time: 1_704_067_800,
            type: "buy",
            entry: 0,
            magic: MONITOR_MAGIC,
            position_id: 77,
            volume: 0.1,
            price: 10.05,
            profit: 0,
            symbol: "XAUUSD",
            comment,
          },
          {
            ticket: 90,
            order: 22,
            time: 1_704_068_100,
            type: "sell",
            entry: 1,
            magic: MONITOR_MAGIC,
            position_id: 77,
            volume: 0.1,
            price: 14,
            profit: 39.5,
            symbol: "XAUUSD",
            comment: "[tp 14]",
          },
        ],
      }),
      now: 1_704_068_100,
    });
    expect(next.trades[0]?.trade.outcome).toBe("win");
    expect(next.trades[0]?.brokerPnl).toBe(39.5);
    expect(next.trades[0]?.trade.exit?.price).toBe(14);
  });

  it("adopts a leftover MT5 position onto a new live session", async () => {
    const book = session();
    const next = await syncLiveSession({
      session: book,
      closed: [{ time: 1_704_068_100, open: 10, high: 11, low: 9.5, close: 10.5 }],
      armed: [],
      tickets: new Map(),
      broker: broker({
        listPositions: async () => [
          {
            ticket: 88,
            type: "sell",
            magic: MONITOR_MAGIC,
            volume: 0.06,
            price_open: 10.2,
            sl: 11,
            tp: 9,
            profit: -1,
            symbol: "XAUUSD",
            comment: "old:ticket",
          },
        ],
      }),
      now: 1_704_068_100,
    });
    expect(next.trades).toHaveLength(1);
    expect(next.trades[0]).toMatchObject({
      key: "adopted|88",
      positionSize: 0.06,
      trade: { outcome: "open", direction: "down", entry: 10.2, activeStop: 11, activeTarget: 9 },
    });
  });

  it("sends a judge stop change to MT5", async () => {
    const book = session();
    const entryTime = "2024-01-01T00:10:00Z";
    const key = `measureSecondEntry|high2|${entryTime}|up`;
    const comment = tradeComment(book.id, key);
    const open = trade(entryTime, "open");
    open.activeStop = 9;
    book.trades.push({
      key,
      functionId: "measureSecondEntry",
      positionSize: 0.1,
      quotePerPoint: 100,
      trade: open,
    });
    const modify = vi.fn(async () => ({ retcode: 10009, deal: 0, order: 0, volume: 0, price: 0, comment: "" }));
    await syncLiveSession({
      session: book,
      closed: [{ time: 1_704_068_100, open: 10, high: 11, low: 9.5, close: 10.5 }],
      armed: [],
      tickets: new Map([[key, { position: 77, syncedStop: 8, syncedTarget: 14, syncedLots: 0.1 }]]),
      broker: broker({
        modifyPosition: modify,
        listPositions: async () => [
          {
            ticket: 77,
            type: "buy",
            magic: MONITOR_MAGIC,
            volume: 0.1,
            price_open: 10,
            sl: 8,
            tp: 14,
            profit: 0,
            symbol: "XAUUSD",
            comment,
          },
        ],
      }),
      now: 1_704_068_100,
    });
    expect(modify).toHaveBeenCalledWith(77, { sl: 9, tp: 14 });
  });

  it("backfills missing MT5 fills as separate rows", async () => {
    const book = session();
    const key = "measureSecondEntry|low1|2024-01-01T00:10:00Z|down";
    const comment = tradeComment(book.id, key);
    const next = await refreshLiveJournal(
      book,
      broker({
        listDeals: async () => [
          {
            ticket: 1,
            order: 21,
            time: 1_704_067_800,
            type: "sell",
            entry: 0,
            magic: MONITOR_MAGIC,
            position_id: 77,
            volume: 0.01,
            price: 10,
            profit: 0,
            symbol: "XAUUSD",
            comment,
          },
          {
            ticket: 2,
            order: 22,
            time: 1_704_068_100,
            type: "buy",
            entry: 1,
            magic: MONITOR_MAGIC,
            position_id: 77,
            volume: 0.01,
            price: 9,
            profit: 1,
            symbol: "XAUUSD",
            comment: "[tp 9]",
          },
          {
            ticket: 3,
            order: 23,
            time: 1_704_067_800,
            type: "sell",
            entry: 0,
            magic: MONITOR_MAGIC,
            position_id: 78,
            volume: 0.01,
            price: 10,
            profit: 0,
            symbol: "XAUUSD",
            comment,
          },
          {
            ticket: 4,
            order: 24,
            time: 1_704_068_100,
            type: "buy",
            entry: 1,
            magic: MONITOR_MAGIC,
            position_id: 78,
            volume: 0.01,
            price: 9,
            profit: 1,
            symbol: "XAUUSD",
            comment: "[tp 9]",
          },
        ],
      }),
      1_704_068_100,
      new Map(),
      { adoptLeftover: false },
    );
    expect(next.trades.map((row) => [row.key, row.trade.outcome, row.brokerPnl])).toEqual([
      [`${key}|#77`, "win", 1],
      [`${key}|#78`, "win", 1],
    ]);
  });

  it("does not place a second stop when MT5 already has the same comment", async () => {
    const book = session();
    const entryTime = "2024-01-01T00:10:00Z";
    const key = `measureSecondEntry|high2|${entryTime}|up`;
    const placed: unknown[] = [];
    await syncLiveSession({
      session: book,
      closed: [{ time: 1_704_067_500, open: 9, high: 9.8, low: 8.8, close: 9.2 }],
      armed: [{ functionId: "measureSecondEntry", trade: trade(entryTime) }],
      tickets: new Map(),
      broker: broker({
        listOrders: async () => [
          {
            ticket: 21,
            type: "buy_stop",
            magic: MONITOR_MAGIC,
            volume: 0.1,
            price_open: 10,
            sl: 8,
            tp: 14,
            symbol: "XAUUSD",
            comment: tradeComment(book.id, key),
          },
        ],
        placeOrder: async (input) => {
          placed.push(input);
          return { retcode: 10009, deal: 0, order: 22, volume: input.volume, price: input.price ?? 0, comment: "" };
        },
      }),
      now: 1_704_067_500,
    });
    expect(placed).toEqual([]);
  });

  it("cancels every pending order with the same comment", async () => {
    const book = session();
    const entryTime = "2024-01-01T00:10:00Z";
    const key = `measureSecondEntry|high2|${entryTime}|up`;
    book.trades.push({
      key,
      functionId: "measureSecondEntry",
      positionSize: 0.1,
      quotePerPoint: 100,
      trade: trade(entryTime),
    });
    const cancelled: number[] = [];
    await syncLiveSession({
      session: book,
      closed: [{ time: 1_704_067_800, open: 9.2, high: 9.4, low: 9, close: 9.1 }],
      armed: [],
      tickets: new Map([[key, { order: 21 }]]),
      broker: broker({
        listOrders: async () => [
          {
            ticket: 21,
            type: "buy_stop",
            magic: MONITOR_MAGIC,
            volume: 0.1,
            price_open: 10,
            sl: 8,
            tp: 14,
            symbol: "XAUUSD",
            comment: tradeComment(book.id, key),
          },
          {
            ticket: 22,
            type: "buy_stop",
            magic: MONITOR_MAGIC,
            volume: 0.1,
            price_open: 10,
            sl: 8,
            tp: 14,
            symbol: "XAUUSD",
            comment: tradeComment(book.id, key),
          },
        ],
        cancelOrder: async (ticket) => {
          cancelled.push(ticket);
          return { retcode: 10009, deal: 0, order: ticket, volume: 0, price: 0, comment: "" };
        },
      }),
      now: 1_704_067_800,
    });
    expect(cancelled).toEqual([21, 22]);
  });
});
