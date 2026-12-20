import { describe, expect, it } from "vitest";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  acceptArmedPaper,
  applyMonitorScans,
  assertSessionName,
  fillPaperTouches,
  createMonitorSession,
  formatSessionStart,
  parseMonitorSessionFile,
  deleteMonitorTrade,
  emptyMonitorJournal,
  journalToReports,
  mergeMonitorJournal,
  monitorCashPnl,
  monitorRows,
  monitorSummary,
  monitorTradeKey,
  parseMonitorBody,
  positionSizeForRisk,
  pushMonitorEpoch,
  sessionEquity,
  MonitorJournalError,
  type MonitorSessionFile,
} from "../../src/page/monitorJournal.js";
import { writeMonitorSession } from "../../src/page/monitorStore.js";
import type { SetupReport, SetupTrade } from "../../src/utils/setupMeasure.js";

function trade(partial: Partial<SetupTrade> & Pick<SetupTrade, "basis" | "outcome" | "signalTime">): SetupTrade {
  return {
    direction: "up",
    signalPrice: 10,
    entry: 10,
    stop: 8,
    target: 14,
    risk: 2,
    reward: 4,
    rewardRisk: 2,
    maxRewardRisk: null,
    range: { start: partial.signalTime },
    revisions: [],
    sizeMarks: [],
    workingOrders: [],
    activeStop: 8,
    activeTarget: 14,
    remainingSize: partial.outcome === "open" ? 1 : 0,
    ...partial,
  };
}

function report(functionId: string, trades: SetupTrade[]): SetupReport {
  return {
    functionId,
    trades,
    invalid: [],
    stats: {
      count: trades.length,
      filled: 0,
      wins: 0,
      losses: 0,
      open: 0,
      unfilled: 0,
      winRate: null,
      avgRewardRisk: null,
    },
    byBasis: {},
  };
}

const early = "2024-01-01T00:00:00Z";
const inside = "2024-01-02T00:00:00Z";
const windowStart = "2024-01-01T12:00:00Z";

describe("mergeMonitorJournal", () => {
  it("replaces an in-window trade and keeps one that scrolled out", () => {
    const stale = trade({ basis: "high1", outcome: "open", signalTime: inside, activeStop: 8 });
    const frozen = trade({ basis: "high2", outcome: "open", signalTime: early });
    const previous = emptyMonitorJournal("XAUUSD", "M5");
    previous.trades = [
      { key: monitorTradeKey("measureSecondEntry", stale), functionId: "measureSecondEntry", trade: stale },
      { key: monitorTradeKey("measureSecondEntry", frozen), functionId: "measureSecondEntry", trade: frozen },
    ];
    const updated = trade({ basis: "high1", outcome: "open", signalTime: inside, activeStop: 9 });
    const next = mergeMonitorJournal(previous, [report("measureSecondEntry", [updated])], {
      enabledIds: ["measureSecondEntry"],
      windowStart,
    });
    expect(next.trades).toHaveLength(2);
    expect(next.trades.find((row) => row.trade.basis === "high1")?.trade.activeStop).toBe(9);
    expect(next.trades.find((row) => row.trade.basis === "high2")?.trade.signalTime).toBe(early);
    expect(next.deleted).toEqual([]);
  });

  it("drops a vanished unfilled signal without a tombstone", () => {
    const gone = trade({ basis: "high1", outcome: "unfilled", signalTime: inside });
    const previous = emptyMonitorJournal("XAUUSD", "M5");
    previous.trades = [
      { key: monitorTradeKey("measureSecondEntry", gone), functionId: "measureSecondEntry", trade: gone },
    ];
    const next = mergeMonitorJournal(previous, [report("measureSecondEntry", [])], {
      enabledIds: ["measureSecondEntry"],
      windowStart,
    });
    expect(next.trades).toEqual([]);
    expect(next.deleted).toEqual([]);
  });

  it("leaves an unchecked function unchanged", () => {
    const kept = trade({ basis: "wedge", outcome: "open", signalTime: inside });
    const previous = emptyMonitorJournal("XAUUSD", "M5");
    previous.trades = [
      { key: monitorTradeKey("measureWedge", kept), functionId: "measureWedge", trade: kept },
    ];
    const next = mergeMonitorJournal(previous, [report("measureSecondEntry", [])], {
      enabledIds: ["measureSecondEntry"],
      windowStart,
    });
    expect(next.trades).toHaveLength(1);
    expect(next.trades[0]?.functionId).toBe("measureWedge");
  });

  it("does not resurrect a deleted key", () => {
    const previous = emptyMonitorJournal("XAUUSD", "M5");
    const row = trade({ basis: "high1", outcome: "open", signalTime: inside });
    const key = monitorTradeKey("measureSecondEntry", row);
    const deleted = deleteMonitorTrade(
      {
        ...previous,
        trades: [{ key, functionId: "measureSecondEntry", trade: row }],
      },
      key,
    );
    const next = mergeMonitorJournal(deleted, [report("measureSecondEntry", [row])], {
      enabledIds: ["measureSecondEntry"],
      windowStart,
    });
    expect(next.trades).toEqual([]);
    expect(next.deleted).toEqual([key]);
  });
});

describe("journalToReports", () => {
  it("extends an open trade to the last closed bar without changing the journal", () => {
    const open = trade({ basis: "high1", outcome: "open", signalTime: inside });
    const journal = emptyMonitorJournal("XAUUSD", "M5");
    journal.trades = [
      { key: monitorTradeKey("measureSecondEntry", open), functionId: "measureSecondEntry", trade: open },
    ];
    const last = "2024-01-03T00:00:00Z";
    const reports = journalToReports(journal, last);
    expect(reports[0]?.trades[0]?.range.end).toBe(last);
    expect(journal.trades[0]?.trade.range.end).toBeUndefined();
  });

  it("omits unfilled pending orders and keeps filled trades", () => {
    const pending = trade({ basis: "low1", outcome: "unfilled", signalTime: inside, direction: "down" });
    const open = trade({ basis: "high1", outcome: "open", signalTime: inside });
    const won = trade({
      basis: "high2",
      outcome: "win",
      signalTime: early,
      exit: { time: inside, price: 14 },
    });
    const journal = emptyMonitorJournal("BTCUSD", "M5");
    journal.trades = [
      { key: monitorTradeKey("measureSecondEntry", pending), functionId: "measureSecondEntry", trade: pending },
      { key: monitorTradeKey("measureSecondEntry", open), functionId: "measureSecondEntry", trade: open },
      { key: monitorTradeKey("measureSecondEntry", won), functionId: "measureSecondEntry", trade: won },
    ];
    const reports = journalToReports(journal);
    expect(reports[0]?.trades.map((row) => [row.basis, row.outcome])).toEqual([
      ["high1", "open"],
      ["high2", "win"],
    ]);
    expect(journal.trades).toHaveLength(3);
  });
});

describe("monitorRows", () => {
  it("splits open and finished trades and shows the live stop", () => {
    const journal = emptyMonitorJournal("XAUUSD", "M5");
    const open = trade({ basis: "high1", outcome: "open", signalTime: inside, activeStop: 9.5 });
    const won = trade({
      basis: "low1",
      outcome: "win",
      signalTime: early,
      direction: "down",
      exit: { time: early, price: 6 },
    });
    journal.trades = [
      { key: monitorTradeKey("measureSecondEntry", open), functionId: "measureSecondEntry", trade: open },
      { key: monitorTradeKey("measureWedge", won), functionId: "measureWedge", trade: won },
    ];
    const rows = monitorRows(journal);
    expect(rows.open.map((row) => [row.status, row.stop, row.lots, row.pnl])).toEqual([
      ["持仓", 9.5, null, null],
    ]);
    expect(rows.done.map((row) => [row.status, row.direction, row.exit, row.pnl])).toEqual([
      ["止盈", "空", "6", 4],
    ]);
  });

  it("hides unfilled pending orders from the table", () => {
    const journal = emptyMonitorJournal("XAUUSD", "M5");
    const pending = trade({ basis: "low1", outcome: "unfilled", signalTime: inside, direction: "down" });
    const open = trade({ basis: "high1", outcome: "open", signalTime: inside });
    journal.trades = [
      { key: monitorTradeKey("measureSecondEntry", pending), functionId: "measureSecondEntry", trade: pending },
      { key: monitorTradeKey("measureSecondEntry", open), functionId: "measureSecondEntry", trade: open },
    ];
    const rows = monitorRows(journal);
    expect(rows.open.map((row) => row.status)).toEqual(["持仓"]);
    expect(rows.done).toEqual([]);
    expect(journal.trades).toHaveLength(2);
  });

  it("shows standard lots, including an add, and the cash pnl", () => {
    const journal = emptyMonitorJournal("XAUUSD", "M5");
    const lost = trade({
      basis: "high1",
      outcome: "loss",
      signalTime: inside,
      risk: 2,
      sizeMarks: [{ time: inside, kind: "add", size: 1, price: 11, remaining: 2, averageEntry: 10.5 }],
    });
    journal.trades = [
      {
        key: monitorTradeKey("measureSecondEntry", lost),
        functionId: "measureSecondEntry",
        positionSize: 0.02,
        quotePerPoint: 100,
        trade: lost,
      },
    ];
    const row = monitorRows(journal).done[0];
    expect(row?.lots).toBe(0.04);
    expect(row?.pnl).toBe(monitorCashPnl(journal.trades[0]!));
  });
});

describe("monitorSummary", () => {
  it("counts filled rows and totals only closed trades", () => {
    const journal = emptyMonitorJournal("XAUUSD", "M5");
    journal.trades = [
      record(trade({ basis: "high1", outcome: "win", signalTime: inside, reward: 4, rewardRisk: 2 })),
      record(trade({ basis: "high2", outcome: "loss", signalTime: early, risk: 2 })),
      record(trade({ basis: "high3", outcome: "open", signalTime: "2024-01-03T00:00:00Z" })),
      record(trade({ basis: "low1", outcome: "unfilled", signalTime: "2024-01-03T00:05:00Z", direction: "down" })),
    ];
    expect(monitorSummary(journal)).toEqual({
      count: 3,
      winRate: 0.5,
      payoffRatio: 2,
      totalPnl: 2,
    });
  });

  it("leaves rates blank when nothing is closed", () => {
    const journal = emptyMonitorJournal("XAUUSD", "M5");
    expect(monitorSummary(journal)).toEqual({
      count: 0,
      winRate: null,
      payoffRatio: null,
      totalPnl: null,
    });
  });
});

function record(row: SetupTrade) {
  return {
    key: monitorTradeKey("measureSecondEntry", row),
    functionId: "measureSecondEntry",
    trade: row,
  };
}

describe("parseMonitorBody", () => {
  it("rejects a body that is not a journal", () => {
    expect(() => parseMonitorBody({ trades: {} }, "XAUUSD", "M5")).toThrow(MonitorJournalError);
  });
});

describe("session risk", () => {
  it("sizes the stop so the cash loss equals equity times the ratio", () => {
    const session = sampleSession();
    const size = positionSizeForRisk(sessionEquity(session), session.maxRiskRatio, 2);
    expect(size).toBe(50);
    const loss = monitorCashPnl({
      key: "k",
      functionId: "measureSecondEntry",
      positionSize: size ?? undefined,
      trade: trade({ basis: "high1", outcome: "loss", signalTime: inside, risk: 2 }),
    });
    expect(loss).toBe(-100);
  });

  it("shrinks the next size after a closed loss", () => {
    const session = sampleSession();
    const first = acceptSized(session, "high1", "loss", inside);
    const next = positionSizeForRisk(sessionEquity(first), first.maxRiskRatio, 2);
    expect(next).toBe(49.5);
  });

  it("sizes a contracted symbol in lots and scales cash by the point value", () => {
    const session = createMonitorSession({
      id: "session-1",
      name: "gold",
      startedAt: early,
      symbol: "XAUUSD",
      timeframe: "M5",
      startingCapital: 1000,
      maxRiskRatio: 0.04,
      contract: { contractSize: 100, minLot: 0.01 },
      detectFrom: inside,
      measureIds: ["measureSecondEntry"],
      options: { judges: ["judgeDoji"] },
    });
    const next = applyMonitorScans(session, {
      currentFrom: inside,
      current: {
        measureIds: ["measureSecondEntry"],
        options: { judges: ["judgeDoji"] },
        reports: [
          report("measureSecondEntry", [
            trade({
              basis: "high1",
              outcome: "loss",
              signalTime: inside,
              entry: 3630,
              stop: 3622,
              risk: 8,
              activeStop: 3622,
            }),
          ]),
        ],
      },
      frozen: [],
    });
    const row = next.trades[0];
    expect(row?.positionSize).toBe(0.05);
    expect(row?.quotePerPoint).toBe(100);
    expect(monitorCashPnl(row!)).toBe(-40);
    expect(sessionEquity(next)).toBe(960);
  });

  it("caps concurrent open lots at equity times the margin ratio over 1000", () => {
    const session = createMonitorSession({
      id: "session-1",
      name: "gold",
      startedAt: early,
      symbol: "XAUUSD",
      timeframe: "M5",
      startingCapital: 1000,
      maxRiskRatio: 0.02,
      maxMarginRatio: 0.02,
      contract: { contractSize: 100, minLot: 0.01 },
      detectFrom: inside,
      measureIds: ["measureSecondEntry"],
      options: { judges: ["judgeDoji"] },
    });
    const open = {
      outcome: "open" as const,
      entry: 3630,
      stop: 3610,
      risk: 20,
      activeStop: 3610,
      remainingSize: 1,
    };
    const next = applyMonitorScans(session, {
      currentFrom: inside,
      current: {
        measureIds: ["measureSecondEntry"],
        options: { judges: ["judgeDoji"] },
        reports: [
          report("measureSecondEntry", [
            trade({ ...open, basis: "high1", signalTime: inside }),
            trade({ ...open, basis: "high2", signalTime: "2024-01-02T00:05:00Z" }),
            trade({ ...open, basis: "high3", signalTime: "2024-01-02T00:10:00Z" }),
          ]),
        ],
      },
      frozen: [],
    });
    expect(next.trades.map((row) => row.positionSize)).toEqual([0.01, 0.01]);
  });

  it("lets a closed trade free the lot room", () => {
    const session = createMonitorSession({
      id: "session-1",
      name: "gold",
      startedAt: early,
      symbol: "XAUUSD",
      timeframe: "M5",
      startingCapital: 1000,
      maxRiskRatio: 0.04,
      maxMarginRatio: 0.02,
      contract: { contractSize: 100, minLot: 0.01 },
      detectFrom: inside,
      measureIds: ["measureSecondEntry"],
      options: { judges: ["judgeDoji"] },
    });
    const next = applyMonitorScans(session, {
      currentFrom: inside,
      current: {
        measureIds: ["measureSecondEntry"],
        options: { judges: ["judgeDoji"] },
        reports: [
          report("measureSecondEntry", [
            trade({
              basis: "high1",
              outcome: "win",
              signalTime: inside,
              entry: 3630,
              stop: 3622,
              risk: 8,
              reward: 0,
              rewardRisk: 0,
              activeStop: 3622,
            }),
            trade({
              basis: "high2",
              outcome: "open",
              signalTime: "2024-01-02T00:05:00Z",
              entry: 3630,
              stop: 3622,
              risk: 8,
              activeStop: 3622,
              remainingSize: 1,
            }),
          ]),
        ],
      },
      frozen: [],
    });
    expect(next.trades.map((row) => row.positionSize)).toEqual([0.02, 0.02]);
  });

  it("skips a fill that is smaller than the minimum lot", () => {
    const session = createMonitorSession({
      id: "session-1",
      name: "gold",
      startedAt: early,
      symbol: "XAUUSD",
      timeframe: "M5",
      startingCapital: 10,
      maxRiskRatio: 0.04,
      contract: { contractSize: 100, minLot: 0.01 },
      detectFrom: inside,
      measureIds: ["measureSecondEntry"],
      options: { judges: ["judgeDoji"] },
    });
    const next = applyMonitorScans(session, {
      currentFrom: inside,
      current: {
        measureIds: ["measureSecondEntry"],
        options: { judges: ["judgeDoji"] },
        reports: [
          report("measureSecondEntry", [
            trade({ basis: "high1", outcome: "loss", signalTime: inside, entry: 3630, risk: 8 }),
          ]),
        ],
      },
      frozen: [],
    });
    expect(next.trades).toEqual([]);
  });

  it("keeps an open trade on its own judges and records the new signal once", () => {
    const session = sampleSession();
    const open = trade({
      basis: "high1",
      outcome: "open",
      signalTime: inside,
      activeStop: 8,
    });
    const held = {
      key: monitorTradeKey("measureSecondEntry", open),
      functionId: "measureSecondEntry",
      judges: ["judgeDoji" as const],
      options: { judges: ["judgeDoji" as const] },
      positionSize: 50,
      trade: open,
    };
    session.trades = [held];
    const moved = trade({
      basis: "high1",
      outcome: "open",
      signalTime: inside,
      activeStop: 9,
    });
    const frozenStop = trade({
      basis: "high1",
      outcome: "open",
      signalTime: inside,
      activeStop: 8.5,
    });
    const created = trade({
      basis: "high2",
      outcome: "win",
      signalTime: "2024-01-03T00:00:00Z",
      exit: { time: "2024-01-03T00:05:00Z", price: 14 },
    });
    const next = applyMonitorScans(session, {
      currentFrom: "2024-01-03T00:00:00Z",
      current: {
        measureIds: ["measureSecondEntry"],
        options: { judges: ["judgeClimax"] },
        reports: [report("measureSecondEntry", [moved, created])],
      },
      frozen: [
        {
          measureIds: ["measureSecondEntry"],
          options: { judges: ["judgeDoji"] },
          reports: [report("measureSecondEntry", [frozenStop])],
        },
      ],
    });
    expect(next.trades.find((row) => row.trade.basis === "high1")?.trade.activeStop).toBe(8.5);
    const added = next.trades.find((row) => row.trade.basis === "high2");
    expect(added?.judges).toEqual(["judgeClimax"]);
    expect(added?.positionSize).toBe(50);
    expect(next.events.filter((event) => event.kind === "entry")).toHaveLength(1);
    expect(next.events.filter((event) => event.kind === "exit")).toHaveLength(1);
    const again = applyMonitorScans(next, {
      currentFrom: "2024-01-03T00:00:00Z",
      current: {
        measureIds: ["measureSecondEntry"],
        options: { judges: ["judgeClimax"] },
        reports: [report("measureSecondEntry", [moved, created])],
      },
      frozen: [
        {
          measureIds: ["measureSecondEntry"],
          options: { judges: ["judgeDoji"] },
          reports: [report("measureSecondEntry", [frozenStop])],
        },
      ],
    });
    expect(again.events.filter((event) => event.kind === "entry" || event.kind === "exit")).toHaveLength(2);
  });

  it("fills a waiting paper trade at the planned entry when the forming bar reaches it", () => {
    const session = sampleSession();
    const armed = trade({ basis: "high1", outcome: "unfilled", signalTime: "2024-01-02T00:05:00Z" });
    const waiting = acceptArmedPaper(
      session,
      [{ functionId: "measureSecondEntry", trade: armed }],
      { time: Math.floor(Date.parse("2024-01-02T00:05:00Z") / 1000), open: 9.5, high: 9.6, low: 9.4, close: 9.5 },
      "2024-01-02T00:00:00Z",
    );
    expect(waiting.trades[0]?.trade.outcome).toBe("unfilled");
    const filled = fillPaperTouches(waiting, {
      time: Math.floor(Date.parse("2024-01-02T00:05:00Z") / 1000),
      open: 9.6,
      high: 10.2,
      low: 9.5,
      close: 10.1,
    });
    expect(filled.trades[0]?.trade.outcome).toBe("open");
    expect(filled.trades[0]?.trade.entry).toBe(10);
  });

  it("keeps one paper order when the same pullback rolls to the next bar", () => {
    const session = sampleSession();
    const first = acceptArmedPaper(
      session,
      [{ functionId: "measureSecondEntry", trade: trade({ basis: "high1", outcome: "unfilled", signalTime: "2024-01-02T00:05:00Z" }) }],
      { time: Math.floor(Date.parse("2024-01-02T00:05:00Z") / 1000), open: 9.5, high: 9.6, low: 9.4, close: 9.5 },
      "2024-01-02T00:00:00Z",
    );
    const rolled = acceptArmedPaper(
      first,
      [{
        functionId: "measureSecondEntry",
        trade: trade({ basis: "high1", outcome: "unfilled", signalTime: "2024-01-02T00:10:00Z", entry: 9.6, signalPrice: 9.6 }),
      }],
      { time: Math.floor(Date.parse("2024-01-02T00:10:00Z") / 1000), open: 9.4, high: 9.5, low: 9.3, close: 9.4 },
      "2024-01-02T00:05:00Z",
    );
    expect(rolled.trades).toHaveLength(1);
    expect(rolled.trades[0]?.trade).toMatchObject({
      basis: "high1",
      signalTime: "2024-01-02T00:10:00Z",
      entry: 9.6,
      outcome: "unfilled",
    });
    expect(rolled.trades[0]?.key).toBe("measureSecondEntry|high1|2024-01-02T00:10:00Z|up");
  });

  it("does not backfill a signal after price already passed the planned entry", () => {
    const session = sampleSession();
    const signalTime = "2024-01-02T00:00:00Z";
    const late = trade({ basis: "high1", outcome: "open", signalTime, entry: 10, stop: 8, target: 14 });
    const next = applyMonitorScans(session, {
      currentFrom: session.detectFrom,
      current: {
        measureIds: ["measureSecondEntry"],
        options: {},
        reports: [report("measureSecondEntry", [late])],
      },
      frozen: [],
      confirm: {
        price: 12,
        at: "2024-01-02T00:15:00Z",
        bars: [{ time: Math.floor(Date.parse(signalTime) / 1000), open: 10, high: 12.4, low: 9.9, close: 12 }],
      },
    });
    expect(next.trades).toEqual([]);
  });

  it("ignores a signal before the detection bar and keeps a vanished one", () => {
    const session = sampleSession();
    const pending = trade({ basis: "high1", outcome: "unfilled", signalTime: inside });
    session.trades = [
      {
        key: monitorTradeKey("measureSecondEntry", pending),
        functionId: "measureSecondEntry",
        judges: [],
        options: {},
        trade: pending,
      },
    ];
    const next = applyMonitorScans(session, {
      currentFrom: session.detectFrom,
      current: {
        measureIds: ["measureSecondEntry"],
        options: {},
        reports: [report("measureSecondEntry", [trade({ basis: "high2", outcome: "open", signalTime: early })])],
      },
      frozen: [],
    });
    expect(next.trades.map((row) => row.trade.basis)).toEqual(["high1"]);
  });

  it("keeps the startup bar when the same options arrive on a later bar", () => {
    const session = sampleSession();
    const later = pushMonitorEpoch(
      session,
      "2024-01-02T00:05:00Z",
      ["measureSecondEntry"],
      { judges: ["judgeDoji"] },
      "2024-01-02T00:05:10Z",
    );
    expect(later).toBe(session);
    expect(later.epochs).toEqual([
      {
        from: inside,
        measureIds: ["measureSecondEntry"],
        options: { judges: ["judgeDoji"] },
      },
    ]);
    expect(later.events).toEqual([]);
  });

  it("pulls a run of identical epochs back to the earliest bar", () => {
    const session = sampleSession();
    session.epochs.push(
      {
        from: "2024-01-02T00:05:00Z",
        measureIds: ["measureSecondEntry"],
        options: { judges: ["judgeDoji"] },
      },
      {
        from: "2024-01-02T00:10:00Z",
        measureIds: ["measureSecondEntry"],
        options: { judges: ["judgeDoji"] },
      },
    );
    session.events.push({
      kind: "judges",
      time: "2024-01-02T00:10:00Z",
      fromBar: "2024-01-02T00:10:00Z",
      judges: ["judgeDoji"],
    });
    const pulled = pushMonitorEpoch(
      session,
      "2024-01-02T00:15:00Z",
      ["measureSecondEntry"],
      { judges: ["judgeDoji"] },
      "2024-01-02T00:15:10Z",
    );
    expect(pulled.epochs.map((epoch) => epoch.from)).toEqual([inside]);
    expect(pulled.events).toEqual([]);
  });

  it("opens the next epoch on the bar where options change", () => {
    const changed = pushMonitorEpoch(
      sampleSession(),
      "2024-01-02T00:05:00Z",
      ["measureSecondEntry"],
      { judges: ["judgeClimax"] },
      "2024-01-02T00:05:10Z",
    );
    expect(changed.epochs.map((epoch) => epoch.from)).toEqual([inside, "2024-01-02T00:05:00Z"]);
    expect(changed.epochs[1]?.options.judges).toEqual(["judgeClimax"]);
  });

  it("replaces the judge list on the same bar", () => {
    const session = pushMonitorEpoch(
      sampleSession(),
      "2024-01-03T00:00:00Z",
      ["measureSecondEntry"],
      { judges: ["judgeDoji"] },
      "2024-01-03T00:00:00Z",
    );
    const replaced = pushMonitorEpoch(
      session,
      "2024-01-03T00:00:00Z",
      ["measureSecondEntry"],
      { judges: ["judgeClimax"] },
      "2024-01-03T00:00:00Z",
    );
    expect(replaced.epochs).toHaveLength(2);
    expect(replaced.epochs[1]?.options.judges).toEqual(["judgeClimax"]);
    expect(replaced.events.filter((event) => event.kind === "judges")).toHaveLength(1);
  });

  it("writes the session file under sessions/", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "monitor-session-"));
    try {
      const file = await writeMonitorSession(sampleSession(), root);
      const saved = JSON.parse(await readFile(file, "utf8")) as MonitorSessionFile;
      expect(saved.id).toBe("session-1");
      expect(file.endsWith(`${path.sep}sessions${path.sep}session-1.json`)).toBe(true);
      expect(saved.name).toBe("gold");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("reads a session file that has no name as its id", () => {
    const { name: _name, ...legacy } = sampleSession();
    expect(parseMonitorSessionFile(legacy).name).toBe("session-1");
  });

  it("formats the start in East-8 to the minute", () => {
    expect(formatSessionStart("2024-01-01T00:15:00Z")).toBe("2024-01-01 08:15");
  });

  it("rejects a blank session name", () => {
    expect(() => assertSessionName("  ")).toThrow(MonitorJournalError);
  });
});

function sampleSession(): MonitorSessionFile {
  return createMonitorSession({
    id: "session-1",
    name: "gold",
    startedAt: early,
    symbol: "XAUUSD",
    timeframe: "M5",
    startingCapital: 10_000,
    maxRiskRatio: 0.01,
    detectFrom: inside,
    measureIds: ["measureSecondEntry"],
    options: { judges: ["judgeDoji"] },
  });
}

function acceptSized(
  session: MonitorSessionFile,
  basis: string,
  outcome: "win" | "loss",
  signalTime: string,
): MonitorSessionFile {
  return applyMonitorScans(session, {
    currentFrom: session.detectFrom,
    current: {
      measureIds: ["measureSecondEntry"],
      options: { judges: ["judgeDoji"] },
      reports: [report("measureSecondEntry", [trade({ basis, outcome, signalTime, risk: 2 })])],
    },
    frozen: [],
  });
}
