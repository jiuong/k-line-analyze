import { describe, expect, it } from "vitest";
import type { Bar } from "../../src/types/bars.js";
import { judgeTrendlineBreak } from "../../src/strategy/judgeTrendlineBreak.js";
import { T0, manageState } from "./judgeState.js";

function flat(prices: number[]): Bar[] {
  return prices.map((price, index) => ({
    time: T0 + index * 60,
    open: price,
    high: price,
    low: price,
    close: price,
  }));
}

describe("judgeTrendlineBreak", () => {
  it("tightens a long on a bear line break and does not exit", () => {
    const bars = [...flat([5, 1, 4, 2, 6, 3]), bar(6, 1, 4, 1, 2)];
    const opinions = judgeTrendlineBreak(1)(manageState("up", bars, { stop: 0 }));
    expect(opinions).toEqual([
      { role: "premise", relation: "against", act: "tighten", stop: 1 },
    ]);
    expect(opinions.some((item) => item.act === "exit")).toBe(false);
  });

  it("tightens a short on a bull line break", () => {
    const bars = [...flat([1, 7, 3, 6, 2, 5, 1, 4]), bar(8, 10, 10, 10, 10)];
    expect(judgeTrendlineBreak(1)(manageState("down", bars, { stop: 12 }))).toEqual([
      { role: "premise", relation: "against", act: "tighten", stop: 10 },
    ]);
  });

  it("submits nothing when the break agrees with the position", () => {
    const bars = [...flat([1, 7, 3, 6, 2, 5, 1, 4]), bar(8, 10, 10, 10, 10)];
    expect(judgeTrendlineBreak(1)(manageState("up", bars, { stop: 0 }))).toEqual([]);
  });

  it("submits nothing when the break bar is not current", () => {
    const bars = [...flat([5, 1, 4, 2, 6, 3]), bar(6, 1, 4, 1, 2)];
    expect(judgeTrendlineBreak(1)(manageState("up", bars, { bar: bars[0]!, stop: 0 }))).toEqual([]);
  });
});

function bar(index: number, open: number, high: number, low: number, close: number): Bar {
  return { time: T0 + index * 60, open, high, low, close };
}
