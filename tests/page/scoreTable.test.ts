import { describe, expect, it } from "vitest";
import { formatScoreRange, sortScoreRows, type ScoreTableRow } from "../../src/page/scoreTable.js";

function row(partial: Partial<ScoreTableRow> & Pick<ScoreTableRow, "symbol">): ScoreTableRow {
  return {
    timeframe: "M5",
    range: "a",
    functionId: "Second entry",
    winRate: 0.5,
    expectancy: 0.2,
    avgPayoffRatio: 1.5,
    count: 1,
    wins: 1,
    losses: 0,
    open: 0,
    unfilled: 0,
    ...partial,
  };
}

describe("sortScoreRows", () => {
  it("sorts dimension text and keeps null metrics last", () => {
    const rows = [
      row({ symbol: "XAUUSD", winRate: null }),
      row({ symbol: "EURUSD", winRate: 0.2 }),
      row({ symbol: "GBPUSD", winRate: 0.8 }),
    ];
    expect(sortScoreRows(rows, "symbol", "asc").map((item) => item.symbol)).toEqual([
      "EURUSD",
      "GBPUSD",
      "XAUUSD",
    ]);
    expect(sortScoreRows(rows, "symbol", "desc").map((item) => item.symbol)).toEqual([
      "XAUUSD",
      "GBPUSD",
      "EURUSD",
    ]);
    expect(sortScoreRows(rows, "winRate", "asc").map((item) => item.symbol)).toEqual([
      "EURUSD",
      "GBPUSD",
      "XAUUSD",
    ]);
    expect(sortScoreRows(rows, "winRate", "desc").map((item) => item.symbol)).toEqual([
      "GBPUSD",
      "EURUSD",
      "XAUUSD",
    ]);
  });

  it("formats an open-ended range", () => {
    expect(formatScoreRange(1_700_000_000, null)).toContain("now");
  });
});
