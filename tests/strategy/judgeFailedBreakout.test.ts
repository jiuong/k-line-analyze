import { describe, expect, it } from "vitest";
import { classifyFailedBreakout } from "../../src/analyze/classifyFailedBreakout.js";
import type { Bar } from "../../src/types/bars.js";
import { judgeFailedBreakout } from "../../src/strategy/judgeFailedBreakout.js";
import { T0, manageState, positionOf } from "./judgeState.js";

function bar(index: number, open: number, high: number, low: number, close: number): Bar {
  return { time: T0 + index * 60, open, high, low, close };
}

function failedBars(): Bar[] {
  const rows: Array<[number, number]> = [
    [12, 14], [10, 12], [8, 10], [6, 8], [4, 6], [2, 4], [0, 2], [2, 4], [4, 6], [6, 8],
    [8, 10], [10, 11.5], [11, 12], [9, 11], [7, 9], [5, 7], [3, 5], [1.2, 3.2], [0.3, 2.3],
    [2, 4], [4, 6], [6, 8], [8, 10], [10, 11.6], [11.2, 12], [10, 11.5], [10, 11.5],
  ];
  return rows
    .map(([low, high], index) => bar(index, low + 0.2, high, low, high - 0.2))
    .concat([
      bar(27, 12.6, 14, 12.4, 13),
      bar(28, 13.2, 15, 13, 14),
      bar(29, 12, 12.5, 8, 10),
    ]);
}

describe("judgeFailedBreakout", () => {
  const bars = failedBars();
  const item = classifyFailedBreakout(bars).results[0]!;
  const position = positionOf(item);

  it("submits an exit opinion when the failure is against the position", () => {
    expect(judgeFailedBreakout(manageState("up", bars, { position }))).toEqual([
      { role: "premise", relation: "against", act: "exit" },
    ]);
  });

  it("submits nothing when the position is already the failed breakout", () => {
    expect(judgeFailedBreakout(manageState("down", bars, { position }))).toEqual([]);
  });

  it("submits nothing for a different position", () => {
    expect(
      judgeFailedBreakout(manageState("up", bars, { position: { ...position, basis: "high2" } })),
    ).toEqual([]);
  });

  it("submits nothing when the entry bar is not current", () => {
    expect(judgeFailedBreakout(manageState("up", bars, { position, bar: bars[0]! }))).toEqual([]);
  });
});
