import { describe, expect, it } from "vitest";
import { classifyBreakoutPullback } from "../../src/analyze/classifyBreakoutPullback.js";
import type { Bar } from "../../src/types/bars.js";
import {
  BREAKOUT_PULLBACK_ADD_SIZE,
  judgeBreakoutPullback,
} from "../../src/strategy/judgeBreakoutPullback.js";
import { T0, manageState, positionOf } from "./judgeState.js";

function bar(index: number, open: number, high: number, low: number, close: number): Bar {
  return { time: T0 + index * 60, open, high, low, close };
}

function pullbackBars(): Bar[] {
  const rows: Array<[number, number]> = [
    [12, 14], [10, 12], [8, 10], [6, 8], [4, 6], [2, 4], [0, 2], [2, 4], [4, 6], [6, 8],
    [8, 10], [10, 11.5], [11, 12], [9, 11], [7, 9], [5, 7], [3, 5], [1.2, 3.2], [0.3, 2.3],
    [2, 4], [4, 6], [6, 8], [8, 10], [10, 11.6], [11.2, 12], [10, 11.5], [10, 11.5],
  ];
  return rows
    .map(([low, high], index) => bar(index, low + 0.2, high, low, high - 0.2))
    .concat([
      bar(27, 12.6, 14, 12.4, 13),
      bar(28, 13, 15, 12.8, 14.6),
      bar(29, 14.6, 16, 14.2, 15.8),
      bar(30, 15.1, 15.2, 14.5, 14.8),
      bar(31, 15, 16.4, 14.8, 16.2),
      bar(32, 14, 14.2, 12.3, 13.2),
      bar(33, 14.2, 18, 14, 17.5),
    ]);
}

describe("judgeBreakoutPullback", () => {
  const bars = pullbackBars();
  const item = classifyBreakoutPullback(bars, { swingSpan: 1 }).results[0]!;
  const position = positionOf(item);

  it("adds when the pullback agrees with the position", () => {
    expect(judgeBreakoutPullback(1)(manageState("up", bars, { position }))).toEqual([
      { role: "premise", relation: "with", act: "add", size: BREAKOUT_PULLBACK_ADD_SIZE },
    ]);
    expect(BREAKOUT_PULLBACK_ADD_SIZE).toBe(1);
  });

  it("submits an exit opinion when the pullback is against the position", () => {
    expect(judgeBreakoutPullback(1)(manageState("down", bars, { position }))).toEqual([
      { role: "premise", relation: "against", act: "exit" },
    ]);
  });

  it("submits nothing for a different position", () => {
    expect(
      judgeBreakoutPullback(1)(manageState("up", bars, { position: { ...position, basis: "high2" } })),
    ).toEqual([]);
  });

  it("submits nothing when the entry bar is not current", () => {
    expect(judgeBreakoutPullback(1)(manageState("up", bars, { position, bar: bars[0]! }))).toEqual([]);
  });
});
