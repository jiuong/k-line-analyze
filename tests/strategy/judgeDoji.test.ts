import { describe, expect, it } from "vitest";
import type { Bar } from "../../src/types/bars.js";
import { DOJI_PARTIAL_FRACTION, judgeDoji } from "../../src/strategy/judgeDoji.js";
import type { TradeManageBar } from "../../src/utils/setupMeasure.js";
import type { SetupDirection } from "../../src/utils/setupPrices.js";
import { toTimeString } from "../../src/utils/time.js";

const T0 = 1_700_000_000;

function candle(index: number, open: number, high: number, low: number, close: number): Bar {
  return { time: T0 + index * 60, open, high, low, close };
}

function state(
  direction: SetupDirection,
  bar: Bar,
  averageEntry: number,
): TradeManageBar {
  return {
    direction,
    position: {
      basis: "high2",
      signalTime: toTimeString(bar.time),
      signalPrice: bar.close,
      range: { start: toTimeString(bar.time) },
    },
    entry: averageEntry,
    averageEntry,
    size: 1,
    stop: direction === "up" ? 8 : 16,
    target: direction === "up" ? 20 : 4,
    initialStop: direction === "up" ? 8 : 16,
    initialTarget: direction === "up" ? 20 : 4,
    entryTime: toTimeString(bar.time),
    fillTime: toTimeString(bar.time),
    barsThroughClose: [bar],
    barsBeforeEntry: [],
    barsFromEntry: [bar],
    bar,
  };
}

describe("judgeDoji", () => {
  it("partials a long doji above the average entry", () => {
    const bar = candle(0, 10, 12, 8, 10.2);
    expect(judgeDoji(state("up", bar, 10))).toEqual([
      {
        role: "manage",
        relation: "with",
        act: "partial",
        fraction: DOJI_PARTIAL_FRACTION,
        price: 10.2,
      },
    ]);
    expect(DOJI_PARTIAL_FRACTION).toBe(0.5);
  });

  it("partials a short doji below the average entry", () => {
    const bar = candle(0, 10, 12, 8, 9.8);
    expect(judgeDoji(state("down", bar, 10))).toEqual([
      {
        role: "manage",
        relation: "with",
        act: "partial",
        fraction: 0.5,
        price: 9.8,
      },
    ]);
  });

  it("submits nothing when the close equals the average entry", () => {
    const bar = candle(0, 10, 12, 8, 10);
    expect(judgeDoji(state("up", bar, 10))).toEqual([]);
  });

  it("submits nothing when the bar is not a doji", () => {
    const bar = candle(0, 10, 14, 10, 14);
    expect(judgeDoji(state("up", bar, 10))).toEqual([]);
  });
});
