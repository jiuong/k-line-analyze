import { describe, expect, it } from "vitest";
import type { Bar } from "../../src/types/bars.js";
import { judgeExtremeRetest } from "../../src/strategy/judgeExtremeRetest.js";
import { T0, manageState } from "./judgeState.js";

function centered(index: number, price: number): Bar {
  return { time: T0 + index * 60, open: price, high: price + 2, low: price - 2, close: price };
}

const higherLow = [8, 2, 10, 4, 9, 3, 11, 5].map((price, index) => centered(index, price));
const lowerHigh = [8, 2, 10, 4, 9, 3, 11, 5].map((price, index) => centered(index, -price));

describe("judgeExtremeRetest", () => {
  it("tightens a long when the higher low first appears", () => {
    const bars = higherLow.slice(0, 5);
    expect(judgeExtremeRetest(1)(manageState("up", bars, { stop: 0 }))).toEqual([
      { role: "premise", relation: "with", act: "tighten", stop: 2 },
    ]);
  });

  it("tightens a short when the lower high is the current bar", () => {
    const bars = lowerHigh.slice(0, 5);
    expect(judgeExtremeRetest(1)(manageState("down", bars, { stop: 4 }))).toEqual([
      { role: "premise", relation: "with", act: "tighten", stop: -2 },
    ]);
  });

  it("submits nothing when the retest is against the position", () => {
    const bars = higherLow.slice(0, 5);
    expect(judgeExtremeRetest(1)(manageState("down", bars))).toEqual([]);
  });

  it("submits nothing when the retest bar is not current", () => {
    expect(judgeExtremeRetest(1)(manageState("up", higherLow, { stop: 0 }))).toEqual([]);
  });
});
