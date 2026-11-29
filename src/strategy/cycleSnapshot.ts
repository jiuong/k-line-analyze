import { classifyBroadChannel } from "../analyze/classifyBroadChannel.js";
import { classifySpike } from "../analyze/classifySpike.js";
import { classifySwingTrend } from "../analyze/classifySwingTrend.js";
import { classifyTightChannel } from "../analyze/classifyTightChannel.js";
import { classifyTradingRange } from "../analyze/classifyTradingRange.js";
import type { AnalyzeResult } from "../types/analysis.js";
import type { Bar } from "../types/bars.js";
import { toTimeString } from "../utils/time.js";
import type { SetupDirection } from "../utils/setupPrices.js";
import { readMarketCycle } from "./marketTape.js";
import type { CycleSnapshot, MarketForm } from "./resolveTradeConflict.js";

/** Close within this fraction of either edge is `extreme`. */
export const CYCLE_EDGE_BAND = 0.25;

const SPIKE = new Set(["bull_spike", "bear_spike"]);
const CHANNEL = new Set([
  "tight_bull_channel",
  "tight_bear_channel",
  "broad_bull_channel",
  "broad_bear_channel",
]);
const RANGE = new Set([
  "broad_trading_range",
  "tight_trading_range",
  "barbwire",
  "breakout_mode",
]);
const SWING = new Set(["bull_trend", "bear_trend"]);

export type CycleSnapshotOptions = {
  swingSpan?: number;
  edgeBand?: number;
};

/** Form and edge location of the last bar. Does not invent a new detector. */
export function cycleSnapshot(bars: readonly Bar[], options?: CycleSnapshotOptions): CycleSnapshot {
  if (!Array.isArray(bars) || bars.length === 0) {
    throw new TypeError("cycleSnapshot: bars must be a non-empty array");
  }
  const swingSpan = resolveSwingSpan(options);
  const edgeBand = resolveEdgeBand(options);
  const taped = readMarketCycle(bars, swingSpan, edgeBand);
  if (taped) return taped;
  const list = [...bars];
  const lastTime = toTimeString(list[list.length - 1]!.time);
  const chosen = pick(list, swingSpan, lastTime);
  if (chosen === undefined) return { form: "swing", location: "middle" };
  const snapshot: CycleSnapshot = {
    form: chosen.form,
    location: locationOf(list, chosen.result, edgeBand),
  };
  const side = structureSide(chosen.result.name);
  if (side !== undefined) snapshot.side = side;
  return snapshot;
}

function structureSide(name: string): SetupDirection | undefined {
  if (name.includes("bull")) return "up";
  if (name.includes("bear")) return "down";
  return undefined;
}

function pick(
  bars: Bar[],
  swingSpan: number,
  lastTime: string,
): { form: MarketForm; result: AnalyzeResult } | undefined {
  const spike = containing(classifySpike(bars, { swingSpan }).results, SPIKE, lastTime);
  if (spike !== undefined) return { form: "spike", result: spike };
  const channel = containing(
    [
      ...classifyTightChannel(bars, { swingSpan }).results,
      ...classifyBroadChannel(bars, { swingSpan }).results,
    ],
    CHANNEL,
    lastTime,
  );
  if (channel !== undefined) return { form: "channel", result: channel };
  const range = containing(classifyTradingRange(bars, { swingSpan }).results, RANGE, lastTime);
  if (range !== undefined) return { form: "range", result: range };
  const swing = containing(
    classifySwingTrend(bars, { swingSpan, attachEntryMarks: false }).results,
    SWING,
    lastTime,
  );
  if (swing !== undefined) return { form: "swing", result: swing };
  return undefined;
}

function containing(
  results: readonly AnalyzeResult[],
  names: ReadonlySet<string>,
  lastTime: string,
): AnalyzeResult | undefined {
  let chosen: AnalyzeResult | undefined;
  for (const result of results) {
    if (!names.has(result.name) || !covers(result, lastTime)) continue;
    if (chosen === undefined || result.range.start > chosen.range.start) chosen = result;
  }
  return chosen;
}

function covers(result: AnalyzeResult, time: string): boolean {
  if (time < result.range.start) return false;
  return result.range.end === undefined || time <= result.range.end;
}

function locationOf(bars: readonly Bar[], result: AnalyzeResult, edgeBand: number): CycleSnapshot["location"] {
  let high = Number.NEGATIVE_INFINITY;
  let low = Number.POSITIVE_INFINITY;
  let count = 0;
  for (const bar of bars) {
    const time = toTimeString(bar.time);
    if (!covers(result, time)) continue;
    count += 1;
    if (bar.high > high) high = bar.high;
    if (bar.low < low) low = bar.low;
  }
  const height = high - low;
  if (count === 0 || !(height > 0)) return "middle";
  const close = bars[bars.length - 1]!.close;
  const fromLow = (close - low) / height;
  const fromHigh = (high - close) / height;
  return fromLow <= edgeBand || fromHigh <= edgeBand ? "extreme" : "middle";
}

function resolveSwingSpan(options?: CycleSnapshotOptions): number {
  if (options?.swingSpan === undefined) return 2;
  if (!Number.isInteger(options.swingSpan) || options.swingSpan < 1) {
    throw new TypeError("cycleSnapshot: swingSpan must be an integer >= 1");
  }
  return options.swingSpan;
}

function resolveEdgeBand(options?: CycleSnapshotOptions): number {
  if (options?.edgeBand === undefined) return CYCLE_EDGE_BAND;
  if (!Number.isFinite(options.edgeBand) || options.edgeBand <= 0 || options.edgeBand >= 0.5) {
    throw new TypeError("cycleSnapshot: edgeBand must be a finite number in (0, 0.5)");
  }
  return options.edgeBand;
}
