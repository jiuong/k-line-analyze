import { describe, expect, it } from "vitest";
import type { Bar } from "../../src/types/bars.js";
import { SECOND_ENTRY_ADD_SIZE, judgeSecondEntry } from "../../src/strategy/judgeSecondEntry.js";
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

function abcBear(): Bar[] {
  return abcBull().map((bar, index) =>
    candle(index, 100 - bar.close, 100 - bar.low, 100 - bar.high, 100 - bar.open),
  );
}

describe("judgeSecondEntry", () => {
  it("adds on the bar where high2 first appears", () => {
    expect(judgeSecondEntry(manageState("up", abcBull()))).toEqual([
      { role: "premise", relation: "with", act: "add", size: SECOND_ENTRY_ADD_SIZE },
    ]);
    expect(SECOND_ENTRY_ADD_SIZE).toBe(1);
  });

  it("adds on the bar where low2 first appears", () => {
    expect(judgeSecondEntry(manageState("down", abcBear()))).toEqual([
      { role: "premise", relation: "with", act: "add", size: 1 },
    ]);
  });

  it("submits nothing when the second entry is against the position", () => {
    expect(judgeSecondEntry(manageState("down", abcBull()))).toEqual([]);
  });

  it("submits nothing when the entry was already visible", () => {
    const last = abcBull().at(-1)!;
    const bars = [
      ...abcBull(),
      candle(15, last.close, last.high, last.low, last.close),
    ];
    expect(judgeSecondEntry(manageState("up", bars))).toEqual([]);
  });
});
