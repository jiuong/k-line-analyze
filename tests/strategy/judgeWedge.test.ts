import { describe, expect, it } from "vitest";
import { classifyWedge } from "../../src/analyze/classifyWedge.js";
import type { Bar } from "../../src/types/bars.js";
import { judgeWedge } from "../../src/strategy/judgeWedge.js";
import { T0, manageState, positionOf } from "./judgeState.js";

function hl(index: number, high: number, low: number, close = (high + low) / 2): Bar {
  return { time: T0 + index * 60, open: low, high, low, close };
}

function brokenWedge(): Bar[] {
  return [
    hl(0, 9, 9), hl(1, 8, 8), hl(2, 8, 8), hl(3, 10, 8), hl(4, 10, 6), hl(5, 10, 6),
    hl(6, 14, 6), hl(7, 14, 4), hl(8, 14, 4), hl(9, 16, 4), hl(10, 15, 5), hl(11, 6, 2, 3),
  ];
}

describe("judgeWedge", () => {
  const bars = brokenWedge();
  const item = classifyWedge(bars, { swingSpan: 1 }).results[0]!;
  const position = positionOf(item);

  it("submits an exit opinion when the wedge is against the position", () => {
    expect(judgeWedge(1)(manageState("up", bars, { position }))).toEqual([
      { role: "premise", relation: "against", act: "exit" },
    ]);
  });

  it("submits nothing when the wedge agrees with the position", () => {
    expect(judgeWedge(1)(manageState("down", bars, { position }))).toEqual([]);
  });

  it("submits nothing for a different position", () => {
    expect(judgeWedge(1)(manageState("up", bars, { position: { ...position, basis: "high2" } }))).toEqual([]);
  });

  it("submits nothing when the entry bar is not current", () => {
    expect(judgeWedge(1)(manageState("up", bars, { position, bar: bars[0]! }))).toEqual([]);
  });
});
