import type { AnalyzeResult } from "../../src/types/analysis.js";
import type { Bar } from "../../src/types/bars.js";
import type { TradeManageBar, TradePosition } from "../../src/utils/setupMeasure.js";
import type { SetupDirection } from "../../src/utils/setupPrices.js";
import { toTimeString } from "../../src/utils/time.js";

export const T0 = 1_700_000_000;

export function candle(
  index: number,
  open: number,
  high: number,
  low: number,
  close: number,
): Bar {
  return { time: T0 + index * 60, open, high, low, close };
}

export function positionOf(item: AnalyzeResult): TradePosition {
  const entry = item.levels.find((level) => level.name === "Entry");
  if (!entry) throw new Error("positionOf: missing Entry");
  return {
    basis: item.name,
    signalTime: entry.time,
    signalPrice: entry.price,
    range: item.range.end === undefined ? { start: item.range.start } : { start: item.range.start, end: item.range.end },
  };
}

export function manageState(
  direction: SetupDirection,
  bars: readonly Bar[],
  patch: Partial<TradeManageBar> = {},
): TradeManageBar {
  const { bar: patchedBar, position: patchedPosition, ...rest } = patch;
  const bar = patchedBar ?? bars[bars.length - 1]!;
  const position: TradePosition = patchedPosition ?? {
    basis: "high2",
    signalTime: toTimeString(bar.time),
    signalPrice: bar.close,
    range: { start: toTimeString(bars[0]!.time) },
  };
  return {
    direction,
    position,
    entry: direction === "up" ? 10 : 12,
    averageEntry: direction === "up" ? 10 : 12,
    size: 1,
    stop: direction === "up" ? 0 : 20,
    target: direction === "up" ? 30 : 0,
    initialStop: direction === "up" ? 0 : 20,
    initialTarget: direction === "up" ? 30 : 0,
    entryTime: toTimeString(bars[0]!.time),
    fillTime: toTimeString(bars[0]!.time),
    barsThroughClose: bars,
    barsBeforeEntry: [],
    barsFromEntry: bars,
    bar,
    ...rest,
  };
}
