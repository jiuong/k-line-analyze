import { describe, expect, it } from "vitest";
import type { Bar } from "../../src/types/bars.js";
import { judgeOutsideBar } from "../../src/strategy/judgeOutsideBar.js";
import type { TradeManageBar } from "../../src/utils/setupMeasure.js";
import type { SetupDirection } from "../../src/utils/setupPrices.js";
import { toTimeString } from "../../src/utils/time.js";

const T0 = 1_700_000_000;

function candle(index: number, open: number, high: number, low: number, close: number): Bar {
  return { time: T0 + index * 60, open, high, low, close };
}

function state(direction: SetupDirection, bars: Bar[]): TradeManageBar {
  const bar = bars[bars.length - 1]!;
  return {
    direction,
    position: {
      basis: "high2",
      signalTime: toTimeString(bar.time),
      signalPrice: bar.close,
      range: { start: toTimeString(bars[0]!.time) },
    },
    entry: 10,
    averageEntry: 10,
    size: 1,
    stop: 8,
    target: 14,
    initialStop: 8,
    initialTarget: 14,
    entryTime: toTimeString(bars[0]!.time),
    fillTime: toTimeString(bars[0]!.time),
    barsThroughClose: bars,
    barsBeforeEntry: [],
    barsFromEntry: bars,
    bar,
  };
}

describe("judgeOutsideBar", () => {
  it("submits nothing when an outside bar closes against a long", () => {
    const bars = [candle(0, 10, 12, 9, 11), candle(1, 12, 13, 8, 9)];
    expect(judgeOutsideBar(state("up", bars))).toEqual([]);
  });

  it("submits nothing when an outside bar closes against a short", () => {
    const bars = [candle(0, 11, 12, 9, 10), candle(1, 9, 13, 8, 12)];
    expect(judgeOutsideBar(state("down", bars))).toEqual([]);
  });

  it("submits nothing when the bar is not outside", () => {
    const bars = [candle(0, 10, 12, 9, 11), candle(1, 11, 12, 10, 11)];
    expect(judgeOutsideBar(state("up", bars))).toEqual([]);
  });
});
