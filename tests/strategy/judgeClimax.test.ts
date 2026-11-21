import { describe, expect, it } from "vitest";
import { CLIMAX_PARTIAL_FRACTION, judgeClimax } from "../../src/strategy/judgeClimax.js";
import { candle, manageState } from "./judgeState.js";

const bullRun = [
  candle(0, 1, 2, 0.5, 1.9),
  candle(1, 2, 3.2, 1.6, 3.1),
  candle(2, 3, 4.5, 2.8, 4.4),
];

const bearRun = [
  candle(0, 5, 5.2, 3, 3.2),
  candle(1, 4, 4.2, 2, 2.2),
  candle(2, 3, 3.2, 1, 1.2),
];

const doubledLeg = [
  candle(0, 14, 16, 14, 15),
  candle(1, 11, 12, 10, 11.5),
  candle(2, 15, 17, 15, 16),
  candle(3, 18, 20, 18, 19),
  candle(4, 16, 17, 16, 16.4),
  candle(5, 13, 14, 12, 13),
  candle(6, 15.2, 18, 15, 17.8),
  candle(7, 20.2, 24, 20, 23.5),
  candle(8, 28.2, 32, 28, 31.5),
  candle(9, 48, 50, 46, 47),
  candle(10, 40, 42, 39, 40),
];

describe("judgeClimax", () => {
  it("partials a long on the third bull trend bar", () => {
    expect(judgeClimax(manageState("up", bullRun))).toEqual([
      {
        role: "premise",
        relation: "with",
        act: "partial",
        fraction: CLIMAX_PARTIAL_FRACTION,
        price: 4.4,
      },
    ]);
    expect(CLIMAX_PARTIAL_FRACTION).toBe(0.5);
  });

  it("partials a short on the third bear trend bar", () => {
    expect(judgeClimax(manageState("down", bearRun))).toEqual([
      {
        role: "premise",
        relation: "with",
        act: "partial",
        fraction: 0.5,
        price: 1.2,
      },
    ]);
  });

  it("submits nothing when the climax is against the position", () => {
    expect(judgeClimax(manageState("down", bullRun))).toEqual([]);
  });

  it("ignores a doubled-leg climax", () => {
    expect(judgeClimax(manageState("up", doubledLeg, { bar: doubledLeg[9]! }))).toEqual([]);
  });

  it("submits nothing when the third bar is not current", () => {
    const bars = [...bullRun, candle(3, 4, 4.2, 3.8, 4)];
    expect(judgeClimax(manageState("up", bars))).toEqual([]);
  });
});
