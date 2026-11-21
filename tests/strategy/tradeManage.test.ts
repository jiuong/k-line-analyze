import { describe, expect, it } from "vitest";
import type { Bar } from "../../src/types/bars.js";
import { assembleTradeManager, type TradeJudge } from "../../src/strategy/tradeManage.js";
import type { TradeOpinion } from "../../src/strategy/resolveTradeConflict.js";
import type { TradeManageBar } from "../../src/utils/setupMeasure.js";
import { toTimeString } from "../../src/utils/time.js";

const T0 = 1_700_000_000;

function candle(index: number, close: number): Bar {
  return { time: T0 + index * 60, open: close, high: close + 1, low: close - 1, close };
}

function state(size = 1): TradeManageBar {
  const bars = [candle(0, 10), candle(1, 11), candle(2, 12)];
  const bar = bars[2]!;
  return {
    direction: "up",
    position: {
      basis: "high2",
      signalTime: toTimeString(bars[0]!.time),
      signalPrice: 10,
      range: { start: toTimeString(bars[0]!.time) },
    },
    entry: 10,
    averageEntry: 10,
    size,
    stop: 8,
    target: 14,
    initialStop: 8,
    initialTarget: 14,
    entryTime: toTimeString(bars[0]!.time),
    fillTime: toTimeString(bars[1]!.time),
    barsThroughClose: bars,
    barsBeforeEntry: bars.slice(0, 1),
    barsFromEntry: bars.slice(1),
    bar,
  };
}

describe("assembleTradeManager", () => {
  it("rejects a judge list that is not an array of functions", () => {
    expect(() => assembleTradeManager(null as unknown as TradeJudge[])).toThrow(TypeError);
    expect(() => assembleTradeManager([null as unknown as TradeJudge])).toThrow(TypeError);
  });

  it("collects opinions and keeps the tighter stop", () => {
    const first: TradeJudge = (bar) => {
      expect(bar.barsThroughClose).toHaveLength(3);
      expect(bar.barsThroughClose.at(-1)).toBe(bar.bar);
      return [{ role: "manage", relation: "with", act: "tighten", stop: 9 }];
    };
    const second: TradeJudge = () => [{ role: "manage", relation: "with", act: "tighten", stop: 9.5 }];
    expect(assembleTradeManager([first, second])(state())).toEqual([
      { kind: "adjust", stop: 9.5, target: 14 },
    ]);
  });

  it("returns undefined when every judge has no opinion", () => {
    const quiet: TradeJudge = () => [];
    expect(assembleTradeManager([quiet])(state())).toBeUndefined();
    expect(assembleTradeManager([])(state())).toBeUndefined();
  });

  it("takes a partial only while the close is above the average entry", () => {
    const partial: TradeOpinion = {
      role: "manage",
      relation: "with",
      act: "partial",
      fraction: 0.25,
      price: 12,
    };
    expect(assembleTradeManager([() => [partial]])(state())).toEqual([
      { kind: "exit", fraction: 0.25, price: 12 },
    ]);
    const flat = state();
    flat.bar = { ...flat.bar, close: flat.averageEntry };
    flat.barsThroughClose = [...flat.barsThroughClose.slice(0, -1), flat.bar];
    expect(assembleTradeManager([() => [partial]])(flat)).toBeUndefined();
  });

  it("throws when a judge does not return an array", () => {
    const broken = (() => undefined) as unknown as TradeJudge;
    expect(() => assembleTradeManager([broken])(state())).toThrow(/array/);
  });
});
