import { describe, expect, it } from "vitest";
import { classifyDoubleTopBottom } from "../../src/analyze/classifyDoubleTopBottom.js";
import type { Bar } from "../../src/types/bars.js";
import { judgeDoubleTopBottom } from "../../src/strategy/judgeDoubleTopBottom.js";
import { T0, manageState, positionOf } from "./judgeState.js";

function hl(index: number, high: number, low: number, close = (high + low) / 2): Bar {
  return { time: T0 + index * 60, open: low, high, low, close };
}

function zigzag(peaks: number[], valleys: number[]): Bar[] {
  const bars: Bar[] = [hl(0, 10, 8)];
  for (let index = 0; index < peaks.length; index += 1) {
    const peak = peaks[index]!;
    const valley = valleys[index]!;
    bars.push(hl(bars.length, peak, peak - 2));
    bars.push(hl(bars.length, valley + 2, valley));
  }
  return bars;
}

describe("judgeDoubleTopBottom", () => {
  it("submits an exit opinion when a double top breaks against a long", () => {
    const bars = zigzag([20, 20], [5, 8]);
    bars.push(hl(bars.length, 6, 3, 4));
    const item = classifyDoubleTopBottom(bars, { swingSpan: 1 }).results[0]!;
    expect(judgeDoubleTopBottom(1)(manageState("up", bars, { position: positionOf(item) }))).toEqual([
      { role: "premise", relation: "against", act: "exit" },
    ]);
  });

  it("submits an exit opinion when a double bottom breaks against a short", () => {
    const bars = zigzag([20, 15], [5, 5]);
    bars.push(hl(bars.length, 12, 8));
    bars.push(hl(bars.length, 22, 18, 21));
    const item = classifyDoubleTopBottom(bars, { swingSpan: 1 }).results.find(
      (row) => row.name === "double_bottom",
    )!;
    expect(judgeDoubleTopBottom(1)(manageState("down", bars, { position: positionOf(item) }))).toEqual([
      { role: "premise", relation: "against", act: "exit" },
    ]);
  });

  it("submits nothing when the double agrees with the position", () => {
    const bars = zigzag([20, 20], [5, 8]);
    bars.push(hl(bars.length, 6, 3, 4));
    const item = classifyDoubleTopBottom(bars, { swingSpan: 1 }).results[0]!;
    expect(judgeDoubleTopBottom(1)(manageState("down", bars, { position: positionOf(item) }))).toEqual([]);
  });

  it("submits nothing for a different position or an entry that is not current", () => {
    const bars = zigzag([20, 20], [5, 8]);
    bars.push(hl(bars.length, 6, 3, 4));
    const position = positionOf(classifyDoubleTopBottom(bars, { swingSpan: 1 }).results[0]!);
    expect(
      judgeDoubleTopBottom(1)(manageState("up", bars, { position: { ...position, basis: "high2" } })),
    ).toEqual([]);
    expect(judgeDoubleTopBottom(1)(manageState("up", bars, { position, bar: bars[0]! }))).toEqual([]);
  });
});
