import { describe, expect, it } from "vitest";
import type { Bar } from "../../src/types/bars.js";
import { judgeInsideBar } from "../../src/strategy/judgeInsideBar.js";
import type { TradeManageBar } from "../../src/utils/setupMeasure.js";
import type { SetupDirection } from "../../src/utils/setupPrices.js";
import { toTimeString } from "../../src/utils/time.js";

const T0 = 1_700_000_000;

function candle(index: number, open: number, high: number, low: number, close: number): Bar {
  return { time: T0 + index * 60, open, high, low, close };
}

function state(direction: SetupDirection, bars: Bar[], stop: number): TradeManageBar {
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
    stop,
    target: direction === "up" ? 20 : 4,
    initialStop: stop,
    initialTarget: direction === "up" ? 20 : 4,
    entryTime: toTimeString(bars[0]!.time),
    fillTime: toTimeString(bars[0]!.time),
    barsThroughClose: bars,
    barsBeforeEntry: [],
    barsFromEntry: bars,
    bar,
  };
}

describe("judgeInsideBar", () => {
  it("tightens a long to the mother low", () => {
    const bars = [candle(0, 10, 12, 8, 11), candle(1, 10, 11, 9, 10)];
    expect(judgeInsideBar(state("up", bars, 7))).toEqual([
      { role: "manage", relation: "with", act: "tighten", stop: 8 },
    ]);
  });

  it("tightens a short to the mother high", () => {
    const bars = [candle(0, 10, 12, 8, 9), candle(1, 10, 11, 9, 10)];
    expect(judgeInsideBar(state("down", bars, 13))).toEqual([
      { role: "manage", relation: "with", act: "tighten", stop: 12 },
    ]);
  });

  it("submits nothing when the mother side is not tighter", () => {
    const bars = [candle(0, 10, 12, 8, 11), candle(1, 10, 11, 9, 10)];
    expect(judgeInsideBar(state("up", bars, 9))).toEqual([]);
  });

  it("submits nothing when the bar is not inside", () => {
    const bars = [candle(0, 10, 12, 8, 11), candle(1, 10, 13, 9, 12)];
    expect(judgeInsideBar(state("up", bars, 7))).toEqual([]);
  });
});
