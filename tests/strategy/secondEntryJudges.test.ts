import { describe, expect, it } from "vitest";
import { measureSecondEntry } from "../../src/analyze/measureSecondEntry.js";
import { judgeClimax } from "../../src/strategy/judgeClimax.js";
import { judgeDoji } from "../../src/strategy/judgeDoji.js";
import { judgeFailedBreakout } from "../../src/strategy/judgeFailedBreakout.js";
import { judgeInsideBar } from "../../src/strategy/judgeInsideBar.js";
import { judgeMicroDouble } from "../../src/strategy/judgeMicroDouble.js";
import { judgeOutsideBar } from "../../src/strategy/judgeOutsideBar.js";
import { judgeReversalSignal } from "../../src/strategy/judgeReversalSignal.js";
import { judgeSecondEntry } from "../../src/strategy/judgeSecondEntry.js";
import { judgeSignalBar } from "../../src/strategy/judgeSignalBar.js";
import { resolveSecondEntryJudges, secondEntryJudges } from "../../src/strategy/secondEntryJudges.js";
import { SECOND_ENTRY_JUDGES } from "../../src/strategy/scoreCatalog.js";
import { judgeTrendBar } from "../../src/strategy/judgeTrendBar.js";
import { assembleTradeManager } from "../../src/strategy/tradeManage.js";
import type { Bar } from "../../src/types/bars.js";
import { candle, manageState } from "./judgeState.js";

function abcBull(): Bar[] {
  return [
    candle(0, 50, 55, 48, 52),
    candle(1, 52, 54, 40, 42),
    candle(2, 22, 35, 20, 34),
    candle(3, 34, 55, 33, 54),
    candle(4, 54, 70, 53, 68),
    candle(5, 66, 67, 58, 59),
    candle(6, 59, 60, 50, 51),
    candle(7, 51, 58, 50.5, 57),
    candle(8, 57, 62, 56, 61),
    candle(9, 60, 61, 54, 55),
    candle(10, 55, 56, 52, 53),
    candle(11, 54, 72, 53, 71),
    candle(12, 71, 80, 70, 79),
    candle(13, 79, 78, 74, 75),
    candle(14, 75, 76, 73, 74),
  ];
}

describe("secondEntryJudges", () => {
  it("lists the nine post-fill judges in resolution order", () => {
    expect(secondEntryJudges).toHaveLength(9);
    expect(secondEntryJudges[2]).toBe(judgeReversalSignal);
    expect(secondEntryJudges[3]).toBe(judgeClimax);
    expect(secondEntryJudges[4]).toBe(judgeSecondEntry);
    expect(secondEntryJudges[5]).toBe(judgeTrendBar);
    expect(secondEntryJudges[6]).toBe(judgeSignalBar);
    expect(secondEntryJudges[7]).toBe(judgeInsideBar);
    expect(secondEntryJudges[8]).toBe(judgeDoji);
    expect(secondEntryJudges).not.toContain(judgeOutsideBar);
    expect(secondEntryJudges).not.toContain(judgeFailedBreakout);
    expect(secondEntryJudges).not.toContain(judgeMicroDouble);
  });

  it("resolves a judge subset in catalog order and keeps an empty list empty", () => {
    expect(SECOND_ENTRY_JUDGES.map((item) => item.id)).toEqual([
      "judgeTrendlineBreak",
      "judgeExtremeRetest",
      "judgeReversalSignal",
      "judgeClimax",
      "judgeSecondEntry",
      "judgeTrendBar",
      "judgeSignalBar",
      "judgeInsideBar",
      "judgeDoji",
    ]);
    expect(resolveSecondEntryJudges(undefined)).toBe(secondEntryJudges);
    expect(resolveSecondEntryJudges([])).toEqual([]);
    expect(resolveSecondEntryJudges(["judgeDoji", "judgeClimax"])).toEqual([
      secondEntryJudges[3],
      secondEntryJudges[8],
    ]);
  });

  it("tightens and takes one partial when the break bar is already in the past", () => {
    const bars = [
      ...abcBull().slice(0, -1),
      candle(14, 75, 76, 74, 75.5),
    ];
    const actions = assembleTradeManager(secondEntryJudges)(
      manageState("up", bars, {
        entry: 56,
        averageEntry: 56,
        stop: 20,
        target: 102,
        initialStop: 20,
        initialTarget: 102,
      }),
    );
    expect(actions).toEqual([
      { kind: "adjust", stop: 74, target: 102 },
      { kind: "exit", fraction: 0.5, price: 75.5 },
    ]);
  });

  it("does not add while an against reversal is unresolved", () => {
    const actions = assembleTradeManager(secondEntryJudges)(manageState("up", abcBull()));
    expect(actions).toBeUndefined();
  });

  it("does not add when the second entry is against the position", () => {
    const actions = assembleTradeManager(secondEntryJudges)(manageState("down", abcBull())) ?? [];
    expect(actions.filter((action) => action.kind === "add")).toEqual([]);
  });

  it("applies the default judges and leaves an empty list on the planned stop", () => {
    const bars = abcBull();
    const managed = measureSecondEntry(bars);
    const explicit = measureSecondEntry(bars, { judges: secondEntryJudges });
    const unmanaged = measureSecondEntry(bars, { judges: [] });
    expect(explicit.trades).toEqual(managed.trades);
    const planned = unmanaged.trades[0]!;
    const advised = managed.trades[0]!;
    expect(planned.revisions).toEqual([]);
    expect(planned.activeStop).toBe(planned.stop);
    expect(advised.revisions.length).toBeGreaterThan(0);
    expect(advised.activeStop).toBeGreaterThan(advised.stop);
    expect(advised.entry).toBe(planned.entry);
    expect(advised.target).toBe(planned.target);
  });
});
