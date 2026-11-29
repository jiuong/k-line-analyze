import {
  createTradingRangeCursor,
  pushTradingRangeBar,
  tradingRangeEdgePrices,
  type TradingRangeSpan,
} from "../analyze/classifyTradingRange.js";
import {
  createReversalSignalCursor,
  pushReversalSignalBar,
} from "../analyze/classifyReversalSignal.js";
import type { Bar } from "../types/bars.js";
import { isBearTrendBar, isBullTrendBar, FOLLOW_THROUGH_BARS } from "../utils/barPredicates.js";
import { barRange } from "../utils/barMetrics.js";
import { pricesWithin } from "../utils/priceCluster.js";
import { createSwingCursor, pushSwingBar, type Swing } from "../utils/swings.js";
import { swingLegsFromSwings, type SwingLeg } from "../utils/swingLegs.js";
import { toTimeString } from "../utils/time.js";
import { channelFromLegs, closesBeyond, type FittedChannel } from "../utils/trendline.js";
import type { SetupDirection } from "../utils/setupPrices.js";
import type { CycleSnapshot, ReversalSteps } from "./resolveTradeConflict.js";

const EMPTY_STEPS: ReversalSteps = {
  lineBreak: false,
  failedRetest: false,
  signalBar: false,
  followThrough: false,
};

const RETEST_TOLERANCE_RATIO = 0.25;

export type MarketTape = {
  readonly bars: readonly Bar[];
  readonly span: number;
  readonly edgeBand: number;
  readonly cycles: readonly CycleSnapshot[];
  readonly up: readonly ReversalSteps[];
  readonly down: readonly ReversalSteps[];
};

type Placement = {
  tape: MarketTape;
  index: number;
};

type Extreme = { index: number; price: number };

type BreakScan = {
  channels: readonly FittedChannel[];
  bear?: number;
  bull?: number;
};

const placed = new WeakMap<Bar, Placement>();

/**
 * One left-to-right pass. Bar `i` confirms only swing `i - span`.
 * Cycle cells and reversal steps match `cycleSnapshot` / `reversalSequence`
 * on each prefix. Later reads of those prefixes return the stored cell.
 */
export function buildMarketTape(
  bars: readonly Bar[],
  options?: { swingSpan?: number; edgeBand?: number },
): MarketTape {
  if (!Array.isArray(bars) || bars.length === 0) {
    throw new TypeError("buildMarketTape: bars must be a non-empty array");
  }
  const span = resolveSpan(options?.swingSpan);
  const edgeBand = resolveEdgeBand(options?.edgeBand);
  const swings = createSwingCursor(span);
  const ranges = createTradingRangeCursor();
  const signals = createReversalSignalCursor();
  const cycles: CycleSnapshot[] = [];
  const up: ReversalSteps[] = [];
  const down: ReversalSteps[] = [];
  let swingRef: readonly Swing[] = swings.swings;
  let legs: readonly SwingLeg[] = [];
  let breaks: BreakScan = { channels: [] };
  let highPoints: Extreme[] = [];
  let lowPoints: Extreme[] = [];
  let rangeSum = 0;
  let priorHigh = Number.NEGATIVE_INFINITY;
  let priorLow = Number.POSITIVE_INFINITY;

  for (const bar of bars) {
    pushSwingBar(swings, bar);
    if (swings.swings !== swingRef) {
      swingRef = swings.swings;
      legs = swingLegsFromSwings(swingRef);
      highPoints = extremes(legs, "high");
      lowPoints = extremes(legs, "low");
      breaks = scanBreaks(swings.bars, legs);
    } else {
      noteBreak(breaks, swings.bars);
    }
    rangeSum += barRange(bar);
    const segments = pushTradingRangeBar(ranges, bar, legs);
    signals.bars.push(bar);
    pushReversalSignalBar(signals);
    const tolerance = RETEST_TOLERANCE_RATIO * (rangeSum / swings.bars.length);
    const cycle = cycleOf(swings.bars, segments, edgeBand, cycles[cycles.length - 1], bar, priorHigh, priorLow);
    cycles.push(cycle);
    up.push(stepsOf(swings.bars, "up", breaks.bear, retestIndex(highPoints, tolerance, "lower"), signals.bear, followIndex(swings.bars, segments, "up")));
    down.push(stepsOf(swings.bars, "down", breaks.bull, retestIndex(lowPoints, tolerance, "higher"), signals.bull, followIndex(swings.bars, segments, "down")));
    if (bar.high > priorHigh) priorHigh = bar.high;
    if (bar.low < priorLow) priorLow = bar.low;
  }

  const tape: MarketTape = { bars, span, edgeBand, cycles, up, down };
  for (let index = 0; index < bars.length; index += 1) {
    placed.set(bars[index]!, { tape, index });
  }
  return tape;
}

export function readMarketCycle(
  bars: readonly Bar[],
  span: number,
  edgeBand: number,
): CycleSnapshot | undefined {
  const tape = placement(bars, span, edgeBand);
  if (!tape) return undefined;
  return { ...tape.cycles[bars.length - 1]! };
}

export function readMarketSteps(
  bars: readonly Bar[],
  direction: SetupDirection,
  span: number,
): ReversalSteps | undefined {
  const tape = placement(bars, span, undefined);
  if (!tape) return undefined;
  const steps = direction === "up" ? tape.up : tape.down;
  return { ...steps[bars.length - 1]! };
}

function placement(bars: readonly Bar[], span: number, edgeBand: number | undefined): MarketTape | undefined {
  if (bars.length === 0) return undefined;
  const first = placed.get(bars[0]!);
  const last = placed.get(bars[bars.length - 1]!);
  if (!first || !last || first.tape !== last.tape) return undefined;
  if (first.index !== 0 || last.index !== bars.length - 1) return undefined;
  if (first.tape.span !== span) return undefined;
  if (edgeBand !== undefined && first.tape.edgeBand !== edgeBand) return undefined;
  return first.tape;
}

function cycleOf(
  bars: readonly Bar[],
  segments: readonly TradingRangeSpan[],
  edgeBand: number,
  previous: CycleSnapshot | undefined,
  bar: Bar,
  priorHigh: number,
  priorLow: number,
): CycleSnapshot {
  const covered = covering(bars, segments);
  if (
    previous?.form === "swing" &&
    previous.side !== undefined &&
    covered === undefined &&
    extendsSwing(previous.side, bar, priorHigh, priorLow)
  ) {
    return { form: "swing", side: previous.side, location: "middle" };
  }
  if (covered === undefined) return { form: "swing", location: "middle" };
  return { form: "range", location: locationOf(bars, covered, edgeBand) };
}

function extendsSwing(side: SetupDirection, bar: Bar, priorHigh: number, priorLow: number): boolean {
  return side === "up" ? bar.high > priorHigh : bar.low < priorLow;
}

function covering(bars: readonly Bar[], segments: readonly TradingRangeSpan[]): TradingRangeSpan | undefined {
  const lastTime = toTimeString(bars[bars.length - 1]!.time);
  let chosen: TradingRangeSpan | undefined;
  let chosenStart = "";
  for (const segment of segments) {
    const start = toTimeString(bars[segment.start]!.time);
    const end = toTimeString(bars[segment.end]!.time);
    if (lastTime < start || lastTime > end) continue;
    if (chosen === undefined || start > chosenStart) {
      chosen = segment;
      chosenStart = start;
    }
  }
  return chosen;
}

function locationOf(bars: readonly Bar[], segment: TradingRangeSpan, edgeBand: number): CycleSnapshot["location"] {
  const start = toTimeString(bars[segment.start]!.time);
  const end = toTimeString(bars[segment.end]!.time);
  let high = Number.NEGATIVE_INFINITY;
  let low = Number.POSITIVE_INFINITY;
  let count = 0;
  for (const bar of bars) {
    const time = toTimeString(bar.time);
    if (time < start || time > end) continue;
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

function stepsOf(
  bars: readonly Bar[],
  direction: SetupDirection,
  lineBreak: number | undefined,
  failedRetest: number | undefined,
  signalBar: number | undefined,
  followThrough: number | undefined,
): ReversalSteps {
  const indexes = [lineBreak, failedRetest, signalBar, followThrough].filter(
    (index): index is number => index !== undefined,
  );
  if (indexes.length === 0) return EMPTY_STEPS;
  if (renewedExtreme(bars, direction, Math.min(...indexes))) return EMPTY_STEPS;
  return {
    lineBreak: lineBreak !== undefined,
    failedRetest: failedRetest !== undefined,
    signalBar: signalBar !== undefined,
    followThrough: followThrough !== undefined,
  };
}

function renewedExtreme(bars: readonly Bar[], direction: SetupDirection, earliest: number): boolean {
  if (earliest <= 0) return false;
  if (direction === "up") {
    let prior = Number.NEGATIVE_INFINITY;
    for (let index = 0; index < earliest; index += 1) {
      if (bars[index]!.high > prior) prior = bars[index]!.high;
    }
    for (let index = earliest; index < bars.length; index += 1) {
      if (bars[index]!.high > prior) return true;
    }
    return false;
  }
  let prior = Number.POSITIVE_INFINITY;
  for (let index = 0; index < earliest; index += 1) {
    if (bars[index]!.low < prior) prior = bars[index]!.low;
  }
  for (let index = earliest; index < bars.length; index += 1) {
    if (bars[index]!.low < prior) return true;
  }
  return false;
}

function scanBreaks(bars: readonly Bar[], legs: readonly SwingLeg[]): BreakScan {
  const channels = channelFromLegs(legs);
  return { channels, ...breakHits(bars, channels, 0) };
}

function noteBreak(scan: BreakScan, bars: readonly Bar[]): void {
  const hit = breakHits(bars, scan.channels, bars.length - 1);
  if (hit.bear !== undefined && (scan.bear === undefined || hit.bear < scan.bear)) scan.bear = hit.bear;
  if (hit.bull !== undefined && (scan.bull === undefined || hit.bull < scan.bull)) scan.bull = hit.bull;
}

function breakHits(
  bars: readonly Bar[],
  channels: readonly FittedChannel[],
  fromIndex: number,
): { bear?: number; bull?: number } {
  let bear: number | undefined;
  let bull: number | undefined;
  for (let index = 0; index < channels.length; index += 1) {
    const channel = channels[index]!;
    const lowRail = channel.direction === "bull";
    const first = lowRail ? channel.low1 : channel.high1;
    const second = lowRail ? channel.low2 : channel.high2;
    const start = Math.max(first.index, second.index) + 1;
    const last = Math.min(channelScanEnd(channels, index), bars.length - 1);
    const begin = Math.max(start, fromIndex);
    for (let barIndex = begin; barIndex <= last; barIndex += 1) {
      if (!closesBeyond(bars[barIndex]!, barIndex, { side: lowRail ? "low" : "high", first, second })) continue;
      if (lowRail) {
        if (bear === undefined || barIndex < bear) bear = barIndex;
      } else if (bull === undefined || barIndex < bull) bull = barIndex;
      break;
    }
  }
  return { bear, bull };
}

function channelScanEnd(channels: readonly FittedChannel[], index: number): number {
  const current = channels[index]!;
  const lastTouch = Math.max(
    current.high1.index,
    current.high2.index,
    current.low1.index,
    current.low2.index,
  );
  for (let next = index + 1; next < channels.length; next += 1) {
    const later = channels[next]!;
    if (later.direction !== current.direction) continue;
    const touches = [later.high1.index, later.high2.index, later.low1.index, later.low2.index].filter(
      (touch) => touch > lastTouch,
    );
    if (touches.length > 0) return Math.min(...touches) - 1;
  }
  return Number.POSITIVE_INFINITY;
}

function extremes(legs: readonly SwingLeg[], side: "high" | "low"): Extreme[] {
  const points: Extreme[] = [];
  for (const leg of legs) {
    const useStart = side === "low" ? leg.direction === "bull" : leg.direction === "bear";
    points.push(
      useStart
        ? { index: leg.startIndex, price: leg.startPrice }
        : { index: leg.endIndex, price: leg.endPrice },
    );
  }
  points.sort((left, right) => left.index - right.index);
  const unique: Extreme[] = [];
  for (const point of points) {
    const prev = unique[unique.length - 1];
    if (prev && prev.index === point.index) continue;
    unique.push(point);
  }
  return unique;
}

function retestIndex(
  points: readonly Extreme[],
  tolerance: number,
  kind: "lower" | "higher",
): number | undefined {
  let earliest: number | undefined;
  for (let index = 0; index < points.length - 1; index += 1) {
    const prior = points[index]!;
    const later = points[index + 1]!;
    const inside = kind === "higher" ? later.price > prior.price : later.price < prior.price;
    if (!inside || pricesWithin(later.price, prior.price, tolerance)) continue;
    if (earliest === undefined || prior.index < earliest) earliest = prior.index;
  }
  return earliest;
}

function followIndex(
  bars: readonly Bar[],
  segments: readonly TradingRangeSpan[],
  direction: SetupDirection,
): number | undefined {
  let earliest: number | undefined;
  for (const segment of segments) {
    const hit = followAgainst(bars, segment, direction);
    if (hit === undefined) continue;
    if (earliest === undefined || hit < earliest) earliest = hit;
  }
  return earliest;
}

function followAgainst(
  bars: readonly Bar[],
  segment: TradingRangeSpan,
  direction: SetupDirection,
): number | undefined {
  const edges = tradingRangeEdgePrices(bars, segment);
  let breakIndex = -1;
  let side: "up" | "down" = "up";
  for (let index = segment.end + 1; index < bars.length; index += 1) {
    const close = bars[index]!.close;
    if (close > edges.high) {
      breakIndex = index;
      side = "up";
      break;
    }
    if (close < edges.low) {
      breakIndex = index;
      side = "down";
      break;
    }
  }
  if (breakIndex < 0) return undefined;
  const edgePrice = side === "up" ? edges.high : edges.low;
  const close = followClose(bars, breakIndex, side, edgePrice);
  if (close === undefined) return undefined;
  const against = direction === "up" ? close < edgePrice : close > edgePrice;
  return against ? breakIndex : undefined;
}

function followClose(
  bars: readonly Bar[],
  breakIndex: number,
  side: "up" | "down",
  edgePrice: number,
): number | undefined {
  const start = breakIndex + 1;
  if (start >= bars.length) return undefined;
  const wantBull = side === "up";
  const same = wantBull ? isBullTrendBar : isBearTrendBar;
  if (!same(bars[start]!)) return undefined;
  if (same(bars[breakIndex]!)) return undefined;
  let end = start - 1;
  for (let index = start; index < bars.length; index += 1) {
    if (!same(bars[index]!)) break;
    const close = bars[index]!.close;
    const beyond = wantBull ? close > edgePrice : close < edgePrice;
    if (!beyond) break;
    end = index;
  }
  if (end - start + 1 < FOLLOW_THROUGH_BARS) return undefined;
  return bars[end]!.close;
}

function resolveSpan(span: number | undefined): number {
  if (span === undefined) return 2;
  if (!Number.isInteger(span) || span < 1) {
    throw new TypeError("buildMarketTape: swingSpan must be an integer >= 1");
  }
  return span;
}

function resolveEdgeBand(edgeBand: number | undefined): number {
  if (edgeBand === undefined) return 0.25;
  if (!Number.isFinite(edgeBand) || edgeBand <= 0 || edgeBand >= 0.5) {
    throw new TypeError("buildMarketTape: edgeBand must be a finite number in (0, 0.5)");
  }
  return edgeBand;
}
