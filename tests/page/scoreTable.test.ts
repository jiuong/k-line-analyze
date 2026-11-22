import { describe, expect, it } from "vitest";
import { SECOND_ENTRY_JUDGES } from "../../src/strategy/scoreCatalog.js";
import {
  formatScoreRange,
  formatScoreSetup,
  mergePinnedScoreRows,
  pinScoreRow,
  scoreLiveKey,
  sortScoreRows,
  unpinScoreRow,
  type ScoreTableRow,
} from "../../src/page/scoreTable.js";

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

describe("formatScoreSetup", () => {
  const none = { partial: false, nested: false, outer: false };

  it("writes overlap, target, entry count, and judges", () => {
    expect(
      formatScoreSetup({
        overlap: { partial: true, nested: true, outer: false },
        target: "TP1",
        entryCount: 2,
        judges: SECOND_ENTRY_JUDGES.map((item) => item.id),
      }),
    ).toBe("部分重叠、内嵌 · TP1 · 第2次 · judge 全选");
  });

  it("lists a judge subset in catalog order and names an empty list", () => {
    expect(
      formatScoreSetup({
        overlap: none,
        judges: ["judgeDoji", "judgeTrendlineBreak"],
      }),
    ).toBe("趋势线突破、十字星");
    expect(formatScoreSetup({ overlap: none, judges: [] })).toBe("无 judge");
  });

  it("omits options the function does not have", () => {
    expect(formatScoreSetup({ overlap: none })).toBe("");
    expect(formatScoreSetup({ overlap: { partial: false, nested: false, outer: true } })).toBe(
      "外包",
    );
  });
});

describe("pinScoreRow", () => {
  it("keeps a pinned row ahead of the sorted live rows", () => {
    const pinnedRow = row({ symbol: "XAUUSD", setup: "第1次" });
    const key = scoreLiveKey("run-1", pinnedRow);
    const pinned = pinScoreRow([], pinnedRow, key);
    const shown = mergePinnedScoreRows(
      pinned,
      [row({ symbol: "EURUSD" }), row({ symbol: "GBPUSD" })],
      "symbol",
      "asc",
    );
    expect(shown.map((item) => item.symbol)).toEqual(["XAUUSD", "EURUSD", "GBPUSD"]);
  });

  it("does not copy the same cell twice and drops it on unpin", () => {
    const pinnedRow = row({ symbol: "XAUUSD" });
    const key = scoreLiveKey("run-1", pinnedRow);
    const once = pinScoreRow([], pinnedRow, key);
    expect(pinScoreRow(once, pinnedRow, key)).toHaveLength(1);
    expect(unpinScoreRow(once, key)).toEqual([]);
  });

  it("keeps a later run even when the cell text matches", () => {
    const pinnedRow = row({ symbol: "XAUUSD", setup: "第2次" });
    const first = pinScoreRow([], pinnedRow, scoreLiveKey("run-1", pinnedRow));
    const both = pinScoreRow(first, pinnedRow, scoreLiveKey("run-2", pinnedRow));
    expect(both).toHaveLength(2);
  });
});
