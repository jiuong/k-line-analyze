import { describe, expect, it } from "vitest";
import type { Bar } from "../../src/types/bars.js";
import { judgeTrendBar } from "../../src/strategy/judgeTrendBar.js";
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
  stop: number,
): TradeManageBar {
  return {
    direction,
    position: {
      basis: "high2",
      signalTime: toTimeString(bar.time),
      signalPrice: bar.close,
      range: { start: toTimeString(bar.time) },
    },
    entry: direction === "up" ? 10 : 12,
    averageEntry: direction === "up" ? 10 : 12,
    size: 1,
    stop,
    target: direction === "up" ? 20 : 4,
    initialStop: stop,
    initialTarget: direction === "up" ? 20 : 4,
    entryTime: toTimeString(bar.time),
    fillTime: toTimeString(bar.time),
    barsThroughClose: [bar],
    barsBeforeEntry: [],
    barsFromEntry: [bar],
    bar,
  };
}

describe("judgeTrendBar", () => {
  it("tightens a long to the bull bar low", () => {
    const bar = candle(0, 10, 14, 10, 14);
    expect(judgeTrendBar(state("up", bar, 8))).toEqual([
      { role: "manage", relation: "with", act: "tighten", stop: 10 },
    ]);
  });

  it("tightens a short to the bear bar high", () => {
    const bar = candle(0, 14, 14, 10, 10);
    expect(judgeTrendBar(state("down", bar, 16))).toEqual([
      { role: "manage", relation: "with", act: "tighten", stop: 14 },
    ]);
  });

  it("submits nothing when the stop is not tighter", () => {
    const bar = candle(0, 10, 14, 10, 14);
    expect(judgeTrendBar(state("up", bar, 11))).toEqual([]);
  });

  it("submits nothing when the close is in the adverse third", () => {
    const bar = candle(0, 14, 14, 10, 10);
    expect(judgeTrendBar(state("up", bar, 8))).toEqual([]);
  });

  it("submits nothing for the other direction", () => {
    const bar = candle(0, 10, 14, 10, 14);
    expect(judgeTrendBar(state("down", bar, 16))).toEqual([]);
  });
});
