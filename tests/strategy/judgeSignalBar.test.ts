import { describe, expect, it } from "vitest";
import type { Bar } from "../../src/types/bars.js";
import { judgeSignalBar } from "../../src/strategy/judgeSignalBar.js";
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

describe("judgeSignalBar", () => {
  it("tightens a long when the bull signal is tighter", () => {
    const bars = [candle(0, 11, 12, 10, 11), candle(1, 10, 13, 10, 13)];
    expect(judgeSignalBar(state("up", bars, 8))).toEqual([
      { role: "manage", relation: "with", act: "tighten", stop: 10 },
    ]);
  });

  it("tightens a short when the bear signal is tighter", () => {
    const bars = [candle(0, 12, 13, 11, 12), candle(1, 13, 13, 10, 10)];
    expect(judgeSignalBar(state("down", bars, 15))).toEqual([
      { role: "manage", relation: "with", act: "tighten", stop: 13 },
    ]);
  });

  it("submits nothing when quality fails", () => {
    const bars = [candle(0, 11, 12, 10, 11), candle(1, 10, 13, 10, 11)];
    expect(judgeSignalBar(state("up", bars, 8))).toEqual([]);
  });

  it("submits nothing when the signal is against the position", () => {
    const bars = [candle(0, 12, 13, 11, 12), candle(1, 13, 13, 10, 10)];
    expect(judgeSignalBar(state("up", bars, 8))).toEqual([]);
  });
});
