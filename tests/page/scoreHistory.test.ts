import { describe, expect, it } from "vitest";
import {
  appendScoreHistory,
  deleteScoreHistory,
  parseScoreHistory,
  SCORE_HISTORY_LIMIT,
  type ScoreHistoryEntry,
} from "../../src/page/scoreHistory.js";
import type { ScoreTableRow } from "../../src/page/scoreTable.js";

function row(symbol: string): ScoreTableRow {
  return {
    symbol,
    timeframe: "M5",
    range: "a",
    functionId: "Second entry",
    winRate: 0.5,
    expectancy: 0.2,
    avgPayoffRatio: 1.1,
    count: 1,
    wins: 1,
    losses: 0,
    open: 0,
    unfilled: 0,
    setup: "TP1",
  };
}

describe("parseScoreHistory", () => {
  it("keeps a saved snapshot and drops broken input", () => {
    const saved = appendScoreHistory([], [row("XAUUSD")], "2026-11-23T01:50:00Z", "snap-1");
    expect(parseScoreHistory(JSON.stringify(saved))).toEqual(saved);
    expect(parseScoreHistory("nope")).toEqual([]);
    expect(parseScoreHistory(null)).toEqual([]);
    expect(parseScoreHistory(JSON.stringify([{ id: "x", savedAt: "t", rows: [] }]))).toEqual([]);
  });

  it("drops the oldest snapshot past the limit and deletes by id", () => {
    let entries: ScoreHistoryEntry[] = [];
    for (let index = 0; index < SCORE_HISTORY_LIMIT + 2; index += 1) {
      entries = appendScoreHistory(entries, [row(`S${index}`)], `t${index}`, `id-${index}`);
    }
    expect(entries).toHaveLength(SCORE_HISTORY_LIMIT);
    expect(entries[0]?.id).toBe("id-2");
    expect(deleteScoreHistory(entries, "id-2").some((entry) => entry.id === "id-2")).toBe(false);
  });
});
