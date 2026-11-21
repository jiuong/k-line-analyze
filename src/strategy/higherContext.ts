import { classifySwingTrend } from "../analyze/classifySwingTrend.js";
import { classifyTradingRange } from "../analyze/classifyTradingRange.js";
import type { Bar } from "../types/bars.js";
import type { AnalysisLabel, AnalyzeResult, Level } from "../types/analysis.js";
import { toUnixSeconds } from "../utils/time.js";
import type { EntryRegime, PriceLocation } from "./entryStrategyConfig.js";

const BROOKS_RANGE = new Set<AnalysisLabel>([
  "broad_trading_range",
  "tight_trading_range",
  "barbwire",
  "breakout_mode",
]);

export type HigherExtremes = {
  high: Level;
  low: Level;
};

export type HigherContext = {
  regime: EntryRegime;
  location: PriceLocation;
  extremes: HigherExtremes | null;
  sourceLabel: AnalysisLabel | null;
};

export type HigherContextOptions = {
  nearRatio?: number;
  preferRangeOverTrend?: boolean;
  ignoreMinorTrend?: boolean;
  swingSpan?: number;
};

const DEFAULTS = {
  nearRatio: 0.25,
  preferRangeOverTrend: true,
  ignoreMinorTrend: true,
} as const;

/**
 * Regime, extremes, and where the last entry close sits versus those extremes.
 * Higher bars after the last entry bar are ignored. Does not fetch.
 */
export function readHigherContext(
  higherBars: Bar[],
  entryBars: Bar[],
  options?: HigherContextOptions,
): HigherContext {
  const decision = decisionBar(entryBars, "readHigherContext");
  const resolved = resolveOptions(options);
  const clipped = clipHigher(higherBars, decision.time);
  if (clipped.length === 0) return unclearContext();

  const span = resolved.swingSpan === undefined ? undefined : { swingSpan: resolved.swingSpan };
  const swing = classifySwingTrend(clipped, { ...span, attachEntryMarks: false });
  const ranges = classifyTradingRange(clipped, span);
  const anchor = clipped[clipped.length - 1]!.time;
  const chosen = chooseActive(
    ranges.results,
    swing.results,
    anchor,
    resolved.preferRangeOverTrend,
    resolved.ignoreMinorTrend,
  );
  if (chosen === null) return unclearContext();

  const extremes = extremesOf(chosen);
  if (extremes === null) return unclearContext();
  return {
    regime: regimeOf(chosen.name),
    location: locate(decision.close, extremes, resolved.nearRatio),
    extremes,
    sourceLabel: chosen.name,
  };
}

function unclearContext(): HigherContext {
  return { regime: "unclear", location: "middle", extremes: null, sourceLabel: null };
}

function decisionBar(bars: Bar[], name: string): Bar {
  if (!Array.isArray(bars) || bars.length === 0) {
    throw new TypeError(`${name}: bars must be a non-empty array`);
  }
  const bar = bars[bars.length - 1]!;
  if (!Number.isFinite(bar.time) || !Number.isFinite(bar.close)) {
    throw new TypeError(`${name}: decision bar time and close must be finite`);
  }
  return bar;
}

function resolveOptions(options: HigherContextOptions | undefined): Required<Omit<HigherContextOptions, "swingSpan">> & {
  swingSpan?: number;
} {
  if (options !== undefined && (typeof options !== "object" || options === null || Array.isArray(options))) {
    throw new TypeError("readHigherContext: options must be an object");
  }
  const nearRatio = options?.nearRatio ?? DEFAULTS.nearRatio;
  if (!Number.isFinite(nearRatio) || nearRatio <= 0 || nearRatio > 1) {
    throw new TypeError("readHigherContext: nearRatio must be a finite number in (0, 1]");
  }
  const swingSpan = options?.swingSpan;
  if (swingSpan !== undefined && (!Number.isInteger(swingSpan) || swingSpan < 1)) {
    throw new TypeError("readHigherContext: swingSpan must be an integer >= 1");
  }
  const preferRangeOverTrend = options?.preferRangeOverTrend ?? DEFAULTS.preferRangeOverTrend;
  const ignoreMinorTrend = options?.ignoreMinorTrend ?? DEFAULTS.ignoreMinorTrend;
  if (typeof preferRangeOverTrend !== "boolean" || typeof ignoreMinorTrend !== "boolean") {
    throw new TypeError("readHigherContext: preferRangeOverTrend and ignoreMinorTrend must be boolean");
  }
  return { nearRatio, preferRangeOverTrend, ignoreMinorTrend, swingSpan };
}

function clipHigher(bars: Bar[], decisionTime: number): Bar[] {
  if (!Array.isArray(bars) || bars.length === 0) {
    throw new TypeError("readHigherContext: bars must be a non-empty array");
  }
  return bars.filter((bar) => bar.time <= decisionTime);
}

function endUnix(result: AnalyzeResult): number {
  return toUnixSeconds(result.range.end ?? result.range.start);
}

function startedBy(results: readonly AnalyzeResult[], time: number): AnalyzeResult[] {
  return results.filter(
    (item) => item.name !== "unclear" && toUnixSeconds(item.range.start) <= time,
  );
}

function coveringAt(results: readonly AnalyzeResult[], time: number): AnalyzeResult[] {
  return startedBy(results, time).filter((item) => time <= endUnix(item));
}

function latestEnded(results: readonly AnalyzeResult[], time: number): AnalyzeResult[] {
  const started = startedBy(results, time);
  if (started.length === 0) return [];
  const latest = Math.max(...started.map((item) => endUnix(item)));
  return started.filter((item) => endUnix(item) === latest);
}

function chooseActive(
  trading: readonly AnalyzeResult[],
  swing: readonly AnalyzeResult[],
  time: number,
  preferRange: boolean,
  ignoreMinor: boolean,
): AnalyzeResult | null {
  const covered = choosePair(
    pickRange(coveringAt(trading, time), coveringAt(swing, time)),
    pickTrend(coveringAt(swing, time), ignoreMinor),
    preferRange,
  );
  if (covered) return covered;
  const range = pickRange(latestEnded(trading, time), latestEnded(swing, time));
  const trend = pickTrend(latestEnded(swing, time), ignoreMinor);
  if (range && trend && endUnix(range) !== endUnix(trend)) {
    return endUnix(range) > endUnix(trend) ? range : trend;
  }
  return choosePair(range, trend, preferRange);
}

function choosePair(
  range: AnalyzeResult | null,
  trend: AnalyzeResult | null,
  preferRange: boolean,
): AnalyzeResult | null {
  if (preferRange && range) return range;
  if (trend) return trend;
  return range;
}

function pickRange(
  trading: readonly AnalyzeResult[],
  swing: readonly AnalyzeResult[],
): AnalyzeResult | null {
  const brooks = trading.filter((item) => BROOKS_RANGE.has(item.name));
  const pool = brooks.length > 0 ? brooks : swing.filter((item) => item.name === "trading_range");
  return widest(pool);
}

function pickTrend(swing: readonly AnalyzeResult[], ignoreMinor: boolean): AnalyzeResult | null {
  const trends = swing.filter((item) => isTrend(item.name, ignoreMinor));
  if (trends.length === 0) return null;
  return trends.reduce((outer, item) => (item.range.start < outer.range.start ? item : outer));
}

function isTrend(name: AnalysisLabel, ignoreMinor: boolean): boolean {
  if (name === "bull_trend" || name === "bear_trend") return true;
  if (ignoreMinor) return false;
  return name === "minor_bull_trend" || name === "minor_bear_trend";
}

function widest(items: readonly AnalyzeResult[]): AnalyzeResult | null {
  let best: AnalyzeResult | null = null;
  let bestSpan = -1;
  for (const item of items) {
    const span = priceSpan(item);
    if (span > bestSpan) {
      best = item;
      bestSpan = span;
    }
  }
  return best;
}

function priceSpan(item: AnalyzeResult): number {
  const extremes = extremesOf(item);
  if (extremes === null) return -1;
  return Math.abs(extremes.high.price - extremes.low.price);
}

function extremesOf(item: AnalyzeResult): HigherExtremes | null {
  if (BROOKS_RANGE.has(item.name) || item.name === "trading_range") {
    const high = levelNamed(item, "RangeHigh");
    const low = levelNamed(item, "RangeLow");
    if (!high || !low) return null;
    return { high, low };
  }
  const start = item.levels.find(
    (level) => level.name === "BullTrendStart" || level.name === "BearTrendStart",
  );
  const end = item.levels.find(
    (level) => level.name === "BullTrendEnd" || level.name === "BearTrendEnd",
  );
  if (!start || !end) return null;
  if (start.price === end.price) {
    return start.time <= end.time ? { low: start, high: end } : { low: end, high: start };
  }
  return start.price > end.price ? { high: start, low: end } : { high: end, low: start };
}

function levelNamed(item: AnalyzeResult, name: Level["name"]): Level | undefined {
  return item.levels.find((level) => level.name === name);
}

function regimeOf(name: AnalysisLabel): EntryRegime {
  if (BROOKS_RANGE.has(name) || name === "trading_range") return "trading_range";
  if (name === "bull_trend" || name === "minor_bull_trend") return "bull_trend";
  if (name === "bear_trend" || name === "minor_bear_trend") return "bear_trend";
  return "unclear";
}

function locate(close: number, extremes: HigherExtremes, nearRatio: number): PriceLocation {
  const top = Math.max(extremes.high.price, extremes.low.price);
  const bottom = Math.min(extremes.high.price, extremes.low.price);
  const span = top - bottom;
  if (!(span > 0)) return "middle";
  const fromHigh = (top - close) / span;
  const fromLow = (close - bottom) / span;
  const nearHigh = fromHigh <= nearRatio;
  const nearLow = fromLow <= nearRatio;
  if (nearHigh && nearLow) {
    if (fromHigh < fromLow) return "near_high";
    if (fromLow < fromHigh) return "near_low";
    return "middle";
  }
  if (nearHigh) return "near_high";
  if (nearLow) return "near_low";
  return "middle";
}
