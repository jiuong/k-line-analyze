import { describe, expect, it } from "vitest";
import { judgeReversalSignal } from "../../src/strategy/judgeReversalSignal.js";
import { candle, manageState } from "./judgeState.js";

const bearish = [
  candle(0, 10, 12, 5, 11),
  candle(1, 11, 13, 8, 12),
  candle(2, 12, 12, 6, 7),
];

const bullish = [
  candle(0, 10, 12, 8, 9),
  candle(1, 9, 10, 7, 8),
  candle(2, 8, 11, 8, 10),
];

describe("judgeReversalSignal", () => {
  it("submits an exit opinion when a bear reversal confirms against a long", () => {
    expect(judgeReversalSignal(manageState("up", bearish))).toEqual([
      { role: "premise", relation: "against", act: "exit" },
    ]);
  });

  it("submits an exit opinion when a bull reversal confirms against a short", () => {
    expect(judgeReversalSignal(manageState("down", bullish))).toEqual([
      { role: "premise", relation: "against", act: "exit" },
    ]);
  });

  it("submits nothing when the reversal agrees with the position", () => {
    expect(judgeReversalSignal(manageState("up", bullish))).toEqual([]);
  });

  it("submits nothing when confirm is not the current bar", () => {
    expect(judgeReversalSignal(manageState("up", bearish, { bar: bearish[0]! }))).toEqual([]);
  });
});
