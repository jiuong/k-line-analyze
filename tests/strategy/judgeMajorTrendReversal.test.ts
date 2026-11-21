import { describe, expect, it } from "vitest";
import { classifyMajorTrendReversal } from "../../src/analyze/classifyMajorTrendReversal.js";
import type { Bar } from "../../src/types/bars.js";
import { judgeMajorTrendReversal } from "../../src/strategy/judgeMajorTrendReversal.js";
import { T0, manageState, positionOf } from "./judgeState.js";

function hl(index: number, high: number, low: number, close = high): Bar {
  return { time: T0 + index * 60, open: low, high, low, close };
}

function channel(withBreak: boolean): Bar[] {
  const bars = [5, 1, 4, 2, 6, 3].map((price, index) => hl(index, price, price));
  bars.push(hl(6, 4, 1, 2), hl(7, 6, 5), hl(8, 4, 3), hl(9, 4, 3.5, 4));
  if (withBreak) bars.push(hl(10, 6, 5, 6));
  return bars;
}

describe("judgeMajorTrendReversal", () => {
  const bars = channel(true);
  const item = classifyMajorTrendReversal(bars, { swingSpan: 1 }).results[0]!;
  const position = positionOf(item);

  it("submits an exit opinion when the reversal is against the position", () => {
    expect(judgeMajorTrendReversal(1)(manageState("down", bars, { position }))).toEqual([
      { role: "premise", relation: "against", act: "exit" },
    ]);
  });

  it("submits nothing when the reversal agrees with the position", () => {
    expect(judgeMajorTrendReversal(1)(manageState("up", bars, { position }))).toEqual([]);
  });

  it("submits nothing for a different position or an entry that is not current", () => {
    expect(
      judgeMajorTrendReversal(1)(manageState("down", bars, { position: { ...position, basis: "high2" } })),
    ).toEqual([]);
    expect(judgeMajorTrendReversal(1)(manageState("down", bars, { position, bar: bars[0]! }))).toEqual([]);
  });

  it("submits nothing on a line break that has no reversal entry", () => {
    const held = channel(false);
    expect(judgeMajorTrendReversal(1)(manageState("down", held, { position }))).toEqual([]);
  });
});
