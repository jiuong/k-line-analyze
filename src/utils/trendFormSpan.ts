import type { Bar } from "../types/bars.js";
import type { Level } from "../types/analysis.js";
import { readSwingLegs } from "../analyze/classifySwingLeg.js";
import { barRange } from "./barMetrics.js";
import { isBearTrendBar, isBullTrendBar } from "./barPredicates.js";
import { toTimeString } from "./time.js";
import type { SwingLeg } from "./swingLegs.js";

/** Same-direction trend bars required before a run is a spike. */
export const SPIKE_MIN_TREND_BARS = 3;

/** A pause inside a spike is one adverse leg of at most this many bars. */
export const SPIKE_MAX_PAUSE_BARS = 2;

/** A tight-channel pullback is one adverse leg of at most this many bars. */
export const TIGHT_MAX_PULLBACK_BARS = 5;

/** Tight pullback depth relative to the prior small trend. Equality counts. */
export const TIGHT_MAX_DEPTH = 0.382;

/** Tight pullback price distance is at most this multiple of the channel's average bar range. */
export const TIGHT_RANGE_MULTIPLE = 2;

export type TrendFormDirection = "bull" | "bear";

export type TrendFormOptions = {
  swingSpan?: number;
};

/** Adverse move between two same-direction small trends. */
export type FormPullback = {
  startIndex: number;
  endIndex: number;
  barCount: number;
  legCount: number;
  /** Adverse distance divided by the prior small trend's height. Infinity when that height is not positive. */
  depth: number;
  priceRange: number;
  priorHeight: number;
};

/** One same-direction run whose connecting pullbacks retrace at most the prior small trend. */
export type TrendFormSpan = {
  direction: TrendFormDirection;
  startIndex: number;
  endIndex: number;
  legs: SwingLeg[];
  pullbacks: FormPullback[];
};

export type FormSegmentKind = "spike" | "tight" | "broad";

/** One spike or channel inside a span. Indexes are bar indexes, both ends inclusive. */
export type FormSegment = {
  kind: FormSegmentKind;
  direction: TrendFormDirection;
  startIndex: number;
  endIndex: number;
  pullbackCount: number;
  maxPullbackBars: number;
  maxDepth: number;
  maxPullbackRange: number;
  averageBarRange: number;
};

export type FormItemEvidence = {
  pullbackCount: number;
  maxPullbackBars: number;
  maxDepth: number;
  maxPullbackRange: number;
  averageBarRange: number;
};

export const EMPTY_FORM_EVIDENCE: FormItemEvidence = {
  pullbackCount: 0,
  maxPullbackBars: 0,
  maxDepth: 0,
  maxPullbackRange: 0,
  averageBarRange: 0,
};

export function assertTrendFormBars(bars: readonly Bar[], functionId: string): void {
  if (!Array.isArray(bars) || bars.length === 0) {
    throw new TypeError(`${functionId}: bars must be a non-empty array`);
  }
}

export function resolveTrendFormSwingSpan(
  options: TrendFormOptions | undefined,
  functionId: string,
): number {
  if (options === undefined) return 2;
  if (options === null || typeof options !== "object" || Array.isArray(options)) {
    throw new TypeError(`${functionId}: options must be an object`);
  }
  if (options.swingSpan === undefined) return 2;
  if (!Number.isInteger(options.swingSpan) || options.swingSpan < 1) {
    throw new TypeError(`${functionId}: swingSpan must be an integer >= 1`);
  }
  return options.swingSpan;
}

/**
 * Group same-direction swing legs. A later leg stays in the group when the
 * pullback from the previous leg retraces at most that leg's height.
 */
export function trendFormSpans(bars: readonly Bar[], swingSpan = 2): TrendFormSpan[] {
  assertTrendFormBars(bars, "trendFormSpans");
  if (!Number.isInteger(swingSpan) || swingSpan < 1) {
    throw new TypeError("trendFormSpans: swingSpan must be an integer >= 1");
  }
  const legs = readSwingLegs(bars as Bar[], swingSpan);
  const spans: TrendFormSpan[] = [];
  let index = 0;
  while (index < legs.length) {
    const direction = legs[index]!.direction;
    const group: SwingLeg[] = [legs[index]!];
    const pullbacks: FormPullback[] = [];
    let last = index;
    for (let next = index + 1; next < legs.length; next++) {
      if (legs[next]!.direction !== direction) continue;
      const pullback = measurePullback(bars, legs[last]!, legs[next]!, direction);
      if (!pullback || pullback.depth > 1) break;
      pullbacks.push(pullback);
      group.push(legs[next]!);
      last = next;
    }
    const first = group[0]!;
    const end = group[group.length - 1]!;
    spans.push({
      direction,
      startIndex: first.startIndex,
      endIndex: end.endIndex,
      legs: group,
      pullbacks,
    });
    index = last + 1;
  }
  return spans;
}

/** Spike and channel pieces for every span, in time order. */
export function trendFormSegments(bars: readonly Bar[], swingSpan = 2): FormSegment[] {
  return trendFormSpans(bars, swingSpan).flatMap((span) => segmentsOf(bars, span));
}

export function formEvidence(segment: FormSegment): FormItemEvidence {
  return {
    pullbackCount: segment.pullbackCount,
    maxPullbackBars: segment.maxPullbackBars,
    maxDepth: segment.maxDepth,
    maxPullbackRange: segment.maxPullbackRange,
    averageBarRange: segment.averageBarRange,
  };
}

/** Earliest bar on a tied high, then the earliest bar on a tied low. */
export function extremeLevels(bars: readonly Bar[], start: number, end: number): Level[] {
  let highIndex = start;
  let lowIndex = start;
  for (let index = start + 1; index <= end; index++) {
    if (bars[index]!.high > bars[highIndex]!.high) highIndex = index;
    if (bars[index]!.low < bars[lowIndex]!.low) lowIndex = index;
  }
  return [
    { name: "BarHigh", price: bars[highIndex]!.high, time: toTimeString(bars[highIndex]!.time) },
    { name: "BarLow", price: bars[lowIndex]!.low, time: toTimeString(bars[lowIndex]!.time) },
  ];
}

function measurePullback(
  bars: readonly Bar[],
  previous: SwingLeg,
  next: SwingLeg,
  direction: TrendFormDirection,
): FormPullback | null {
  if (next.startIndex <= previous.endIndex) return null;
  const startIndex = previous.endIndex + 1;
  const endIndex = next.startIndex;
  let extreme = direction === "bull" ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY;
  let legCount = 0;
  let inLeg = false;
  for (let index = startIndex; index <= endIndex; index++) {
    const bar = bars[index]!;
    if (direction === "bull") extreme = Math.min(extreme, bar.low);
    else extreme = Math.max(extreme, bar.high);
    const adverse = direction === "bull" ? bar.close < bar.open : bar.close > bar.open;
    if (adverse) {
      if (!inLeg) legCount += 1;
      inLeg = true;
    } else {
      inLeg = false;
    }
  }
  const priorHeight =
    direction === "bull"
      ? previous.endPrice - previous.startPrice
      : previous.startPrice - previous.endPrice;
  const priceRange =
    direction === "bull"
      ? Math.max(0, previous.endPrice - extreme)
      : Math.max(0, extreme - previous.endPrice);
  return {
    startIndex,
    endIndex,
    barCount: endIndex - startIndex + 1,
    legCount,
    depth: priorHeight > 0 ? priceRange / priorHeight : Number.POSITIVE_INFINITY,
    priceRange,
    priorHeight,
  };
}

type SpikeRun = { startLeg: number; endLeg: number };

function segmentsOf(bars: readonly Bar[], span: TrendFormSpan): FormSegment[] {
  const runs = spikeRuns(bars, span);
  const segments: FormSegment[] = [];
  let cursor = 0;
  for (const run of runs) {
    if (cursor < run.startLeg) {
      segments.push(...channelSegments(bars, span, cursor, run.startLeg - 1, true));
    } else if (cursor === run.startLeg && cursor > 0) {
      const pullbackOnly = pullbackSegment(bars, span, run.startLeg - 1, run.startLeg);
      if (pullbackOnly) segments.push(...pullbackOnly);
    }
    segments.push(spikeSegment(bars, span, run));
    cursor = run.endLeg + 1;
  }
  if (cursor < span.legs.length) {
    segments.push(...channelSegments(bars, span, cursor, span.legs.length - 1, false));
  }
  return segments;
}

function spikeRuns(bars: readonly Bar[], span: TrendFormSpan): SpikeRun[] {
  const runs: SpikeRun[] = [];
  let index = 0;
  while (index < span.legs.length) {
    const endLeg = maximalSpikeEnd(bars, span, index);
    if (endLeg === null) {
      index += 1;
      continue;
    }
    runs.push({ startLeg: index, endLeg });
    index = endLeg + 1;
  }
  return runs;
}

function maximalSpikeEnd(bars: readonly Bar[], span: TrendFormSpan, startLeg: number): number | null {
  let endLeg = startLeg;
  while (endLeg + 1 < span.legs.length && isSpikePause(span.pullbacks[endLeg]!)) {
    endLeg += 1;
  }
  const start = span.legs[startLeg]!.startIndex;
  const end = span.legs[endLeg]!.endIndex;
  return trendBarCount(bars, span.direction, start, end) >= SPIKE_MIN_TREND_BARS ? endLeg : null;
}

function isSpikePause(pullback: FormPullback): boolean {
  return pullback.legCount === 1 && pullback.barCount >= 1 && pullback.barCount <= SPIKE_MAX_PAUSE_BARS;
}

function channelSegments(
  bars: readonly Bar[],
  span: TrendFormSpan,
  fromLeg: number,
  toLeg: number,
  spikeFollows: boolean,
): FormSegment[] {
  const pullbacks: FormPullback[] = [];
  if (fromLeg > 0) pullbacks.push(span.pullbacks[fromLeg - 1]!);
  for (let index = fromLeg; index < toLeg; index++) pullbacks.push(span.pullbacks[index]!);
  if (spikeFollows) pullbacks.push(span.pullbacks[toLeg]!);
  const start = fromLeg > 0 ? span.pullbacks[fromLeg - 1]!.startIndex : span.legs[fromLeg]!.startIndex;
  const end = spikeFollows
    ? span.legs[toLeg + 1]!.startIndex - 1
    : span.legs[toLeg]!.endIndex;
  return splitChannel(bars, span.direction, start, end, pullbacks);
}

function pullbackSegment(
  bars: readonly Bar[],
  span: TrendFormSpan,
  pullbackIndex: number,
  spikeLeg: number,
): FormSegment[] {
  const pullback = span.pullbacks[pullbackIndex]!;
  const end = span.legs[spikeLeg]!.startIndex - 1;
  return splitChannel(bars, span.direction, pullback.startIndex, end, [pullback]);
}

function splitChannel(
  bars: readonly Bar[],
  direction: TrendFormDirection,
  start: number,
  end: number,
  pullbacks: readonly FormPullback[],
): FormSegment[] {
  if (end < start || pullbacks.length === 0) return [];
  const tightCount = tightPrefixLength(bars, start, end, pullbacks);
  if (tightCount === pullbacks.length) {
    return [channelSegment(bars, "tight", direction, start, end, pullbacks)];
  }
  if (tightCount === 0) {
    return [channelSegment(bars, "broad", direction, start, end, pullbacks)];
  }
  const failing = pullbacks[tightCount]!;
  const tightEnd = failing.startIndex - 1;
  const segments: FormSegment[] = [];
  if (tightEnd >= start) {
    segments.push(
      channelSegment(bars, "tight", direction, start, tightEnd, pullbacks.slice(0, tightCount)),
    );
  }
  if (failing.startIndex <= end) {
    segments.push(
      channelSegment(bars, "broad", direction, failing.startIndex, end, pullbacks.slice(tightCount)),
    );
  }
  return segments;
}

function tightPrefixLength(
  bars: readonly Bar[],
  start: number,
  end: number,
  pullbacks: readonly FormPullback[],
): number {
  let accepted = 0;
  for (let count = 1; count <= pullbacks.length; count++) {
    const candidateEnd = count === pullbacks.length ? end : pullbacks[count]!.startIndex - 1;
    if (candidateEnd < start) break;
    const average = averageBarRange(bars, start, candidateEnd);
    const candidate = pullbacks.slice(0, count);
    if (!candidate.every((pullback) => isTightPullback(pullback, average))) break;
    accepted = count;
  }
  return accepted;
}

function isTightPullback(pullback: FormPullback, average: number): boolean {
  return (
    pullback.legCount === 1 &&
    pullback.barCount >= 1 &&
    pullback.barCount <= TIGHT_MAX_PULLBACK_BARS &&
    pullback.priorHeight > 0 &&
    pullback.depth <= TIGHT_MAX_DEPTH &&
    pullback.priceRange <= TIGHT_RANGE_MULTIPLE * average
  );
}

function channelSegment(
  bars: readonly Bar[],
  kind: "tight" | "broad",
  direction: TrendFormDirection,
  start: number,
  end: number,
  pullbacks: readonly FormPullback[],
): FormSegment {
  return {
    kind,
    direction,
    startIndex: start,
    endIndex: end,
    ...pullbackStats(pullbacks),
    averageBarRange: averageBarRange(bars, start, end),
  };
}

function spikeSegment(bars: readonly Bar[], span: TrendFormSpan, run: SpikeRun): FormSegment {
  const start = span.legs[run.startLeg]!.startIndex;
  const end = span.legs[run.endLeg]!.endIndex;
  const pullbacks = span.pullbacks.slice(run.startLeg, run.endLeg);
  return {
    kind: "spike",
    direction: span.direction,
    startIndex: start,
    endIndex: end,
    ...pullbackStats(pullbacks),
    averageBarRange: averageBarRange(bars, start, end),
  };
}

function pullbackStats(pullbacks: readonly FormPullback[]): Omit<
  FormSegment,
  "kind" | "direction" | "startIndex" | "endIndex" | "averageBarRange"
> {
  return {
    pullbackCount: pullbacks.length,
    maxPullbackBars: pullbacks.reduce((max, pullback) => Math.max(max, pullback.barCount), 0),
    maxDepth: pullbacks.reduce(
      (max, pullback) => Math.max(max, Number.isFinite(pullback.depth) ? pullback.depth : max),
      0,
    ),
    maxPullbackRange: pullbacks.reduce((max, pullback) => Math.max(max, pullback.priceRange), 0),
  };
}

function trendBarCount(
  bars: readonly Bar[],
  direction: TrendFormDirection,
  start: number,
  end: number,
): number {
  let count = 0;
  for (let index = start; index <= end; index++) {
    const bar = bars[index]!;
    if (direction === "bull" ? isBullTrendBar(bar) : isBearTrendBar(bar)) count += 1;
  }
  return count;
}

function averageBarRange(bars: readonly Bar[], start: number, end: number): number {
  if (end < start) return 0;
  let sum = 0;
  let count = 0;
  for (let index = start; index <= end; index++) {
    sum += barRange(bars[index]!);
    count += 1;
  }
  return count === 0 ? 0 : sum / count;
}
