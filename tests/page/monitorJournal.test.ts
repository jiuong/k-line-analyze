import { describe, expect, it } from "vitest";
import {
  deleteMonitorTrade,
  emptyMonitorJournal,
  journalToReports,
  mergeMonitorJournal,
  monitorRows,
  monitorSummary,
  monitorTradeKey,
  parseMonitorBody,
  MonitorJournalError,
} from "../../src/page/monitorJournal.js";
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
    expect(rows.open.map((row) => [row.status, row.stop])).toEqual([["持仓", 9.5]]);
    expect(rows.done.map((row) => [row.status, row.direction, row.exit])).toEqual([
      ["止盈", "空", "6"],
    ]);
  });
});

describe("monitorSummary", () => {
  it("counts every row and totals only closed trades", () => {
    const journal = emptyMonitorJournal("XAUUSD", "M5");
    journal.trades = [
      record(trade({ basis: "high1", outcome: "win", signalTime: inside, reward: 4, rewardRisk: 2 })),
      record(trade({ basis: "high2", outcome: "loss", signalTime: early, risk: 2 })),
      record(trade({ basis: "high3", outcome: "open", signalTime: "2024-01-03T00:00:00Z" })),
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
