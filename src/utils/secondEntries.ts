import type { Bar } from "../types/bars.js";
import type { AnalyzeResult } from "../types/analysis.js";
import { stopBeyond } from "./setupPrices.js";
import { findSwingLegs, type SwingLeg } from "./swingLegs.js";
import { barIndexAt } from "./time.js";

/** One pullback-scoped second entry (H2 / L2 only). */
export type SecondEntryHit = {
  bull: boolean;
  priorIndex: number;
  breakIndex: number;
  entryPrice: number;
  p1Index: number;
  p1Price: number;
  p2Index: number;
  p2Price: number;
  p3Price: number;
  /** Adverse travel from the original impulse end, divided by that impulse's range. */
  depthRatio: number | null;
  /** P1 walked back from the original impulse start. */
  p1RolledBack: boolean;
  /** Later pullback's adverse extreme held the previous one. `null` when `entryCount` is 1. */
  priorLegHeld: boolean | null;
  /** Bar-count breaks in this sequence, including this one. */
  windowHingeCount: number;
};

export type SecondEntryFromPartsOptions = {
  tickSize?: number;
  /**
   * Which bar-counted pullback break to emit inside a major trend.
   * `1` is the first, `2` the second. Integer `>= 1`. Default `2`.
   * A new trend extreme resets the count.
   */
  entryCount?: number;
  /**
   * Swing span for the leg that sets P1.
   * Default `1`. Does not choose which break is entry number N.
   */
  entrySwingSpan?: number;
  /**
   * @deprecated Prefer `entrySwingSpan`. Used for legs when `entrySwingSpan`
   * is omitted (tests / older callers).
   */
  swingSpan?: number;
  functionId?: string;
};

const COUNTED_ENTRY = /^(high|low)([1-9]\d*)$/;

/** Result label for the Nth pullback-window entry (`high2`, `low4`, …). */
export function countedEntryLabel(
  bull: boolean,
  count: number,
): `high${number}` | `low${number}` {
  return bull ? `high${count}` : `low${count}`;
}

/** `high` / `low` when `name` is a counted entry label; otherwise undefined. */
export function countedEntrySide(name: string): "high" | "low" | undefined {
  const match = COUNTED_ENTRY.exec(name);
  if (!match) return undefined;
  return match[1] === "high" ? "high" : "low";
}

/** Overlay shorthand: `high4` → `H4`, `low2` → `L2`. */
export function countedEntryShort(name: string): string | undefined {
  const match = COUNTED_ENTRY.exec(name);
  if (!match) return undefined;
  return `${match[1] === "high" ? "H" : "L"}${match[2]}`;
}

/**
 * Bar-counted entries inside each `bull_trend` / `bear_trend`.
 * Consecutive bars that miss the prior bar's trend-side extreme are one
 * pullback. The next bar that reaches that extreme plus `tick` adds one to
 * the count. A strict new trend extreme resets the count after that bar is
 * scored, so each two-legged pullback can emit its own H2 / L2. Swing legs
 * only place P1. Entry / Stop / Fib use bars through the break bar; callers
 * measure outcomes on later bars separately.
 */
export function findSecondEntriesFrom(
  bars: readonly Bar[],
  majors: readonly AnalyzeResult[],
  _pullbacks: readonly AnalyzeResult[] | undefined,
  options?: SecondEntryFromPartsOptions,
): SecondEntryHit[] {
  if (!Array.isArray(bars)) {
    throw new TypeError("findSecondEntriesFrom: bars must be an array");
  }
  const id = options?.functionId ?? "findSecondEntriesFrom";
  const entryCount = resolveEntryCount(options);
  const entrySpan = resolveEntrySwingSpan(options);
  const tick = resolveTick(options?.tickSize);
  const legs = findSwingLegs(bars, entrySpan);
  const hits: SecondEntryHit[] = [];
  const seen = new Set<string>();

  for (const item of majors) {
    if (item.name !== "bull_trend" && item.name !== "bear_trend") continue;
    const bull = item.name === "bull_trend";
    const span = {
      bull,
      start: barIndexAt(bars, item.range.start, id),
      end: barIndexAt(bars, item.range.end ?? item.range.start, id),
    };
    for (const hit of scanMajor(bars, legs, span, entryCount, tick)) {
      const key = `${hit.bull}|${hit.breakIndex}`;
      if (seen.has(key)) continue;
      seen.add(key);
      hits.push(hit);
    }
  }

  hits.sort((a, b) => a.breakIndex - b.breakIndex || a.priorIndex - b.priorIndex);
  return hits;
}

export type ArmedSecondEntry = {
  bull: boolean;
  priorIndex: number;
  entryPrice: number;
  stop: number;
  p1Price: number;
  p2Price: number;
  p3Price: number;
};

/**
 * Setups whose signal bar is the last closed bar and whose next break would
 * be entry number `entryCount`. Used to hang a stop before that break.
 */
export function findArmedSecondEntriesFrom(
  bars: readonly Bar[],
  majors: readonly AnalyzeResult[],
  options?: SecondEntryFromPartsOptions,
): ArmedSecondEntry[] {
  if (!Array.isArray(bars) || bars.length < 2) return [];
  const entryCount = resolveEntryCount(options);
  const entrySpan = resolveEntrySwingSpan(options);
  const tick = resolveTick(options?.tickSize);
  const legs = findSwingLegs(bars, entrySpan);
  const armed: ArmedSecondEntry[] = [];
  const last = bars.length - 1;

  for (const item of majors) {
    if (item.name !== "bull_trend" && item.name !== "bear_trend") continue;
    const bull = item.name === "bull_trend";
    const span = {
      bull,
      start: barIndexAt(bars, item.range.start, options?.functionId ?? "findArmedSecondEntriesFrom"),
      end: barIndexAt(bars, item.range.end ?? item.range.start, options?.functionId ?? "findArmedSecondEntriesFrom"),
    };
    const pending = armedAtEnd(bars, legs, span, entryCount, tick, last);
    if (pending) armed.push(pending);
  }
  return armed;
}

function armedAtEnd(
  bars: readonly Bar[],
  legs: readonly SwingLeg[],
  span: MajorSpan,
  entryCount: number,
  tick: number,
  last: number,
): ArmedSecondEntry | undefined {
  if (span.start < 0 || span.start >= last || span.end < last) return undefined;
  const bull = span.bull;
  let count = 0;
  let inPullback = false;
  let extreme = bull ? bars[span.start]!.high : bars[span.start]!.low;
  let extremeIndex = span.start;
  let snapExtreme = extreme;
  let snapExtremeIndex = extremeIndex;

  for (let index = span.start + 1; index <= last; index += 1) {
    const prior = bars[index - 1]!;
    const current = bars[index]!;
    const triggered = inPullback && breaksPrior(bull, current, prior, tick);
    if (triggered) {
      count += 1;
      inPullback = false;
    }
    if (makesNewExtreme(bull, current, extreme)) {
      extreme = bull ? current.high : current.low;
      extremeIndex = index;
      count = 0;
      inPullback = false;
    } else if (!triggered) {
      if (!inPullback) {
        inPullback = true;
        snapExtreme = extreme;
        snapExtremeIndex = extremeIndex;
      }
    }
  }

  if (!inPullback || count !== entryCount - 1) return undefined;
  const prior = bars[last]!;
  const entryPrice = bull ? prior.high + tick : prior.low - tick;
  const { impulse } = impulseToExtreme(bars, legs, bull, span.start, snapExtremeIndex, snapExtreme);
  const protective = resolveProtectiveImpulse(bars, legs, impulse, bull, last);
  const direction = bull ? "up" : "down";
  const stop = stopBeyond(protective.p1Price, direction, tick > 0 ? tick : undefined);
  const stopOk = bull ? stop < entryPrice : stop > entryPrice;
  if (!stopOk) return undefined;
  return {
    bull,
    priorIndex: last,
    entryPrice,
    stop,
    p1Price: protective.p1Price,
    p2Price: protective.p2Price,
    p3Price: bull ? prior.low : prior.high,
  };
}

type MajorSpan = {
  bull: boolean;
  start: number;
  end: number;
};

type ProtectiveImpulse = {
  p1Index: number;
  p1Price: number;
  p2Index: number;
  p2Price: number;
};

/**
 * If the pullback after the fine impulse violates its start (bear: PB high >
 * start; bull: PB low < start), walk back to earlier same-direction leg starts
 * until the defense still holds. P2 stays the original impulse end.
 */
export function resolveProtectiveImpulse(
  bars: readonly Bar[],
  legs: readonly SwingLeg[],
  impulse: SwingLeg,
  bull: boolean,
  breakIndex: number,
): ProtectiveImpulse {
  const withDir: SwingLeg["direction"] = bull ? "bull" : "bear";
  const p2Index = impulse.endIndex;
  const p2Price = impulse.endPrice;
  let p1Index = impulse.startIndex;
  let p1Price = impulse.startPrice;
  const pbExtreme = pullbackAdverseExtreme(
    bars,
    impulse.endIndex,
    breakIndex,
    bull,
  );

  while (pbExtreme !== undefined && startViolated(bull, pbExtreme, p1Price)) {
    const prev = priorWithTrendLeg(legs, withDir, p1Index);
    if (prev === undefined) break;
    p1Index = prev.startIndex;
    p1Price = prev.startPrice;
  }

  return { p1Index, p1Price, p2Index, p2Price };
}

function impulseDepthRatio(
  bars: readonly Bar[],
  impulse: SwingLeg,
  breakIndex: number,
  bull: boolean,
): number | null {
  const span = Math.abs(impulse.endPrice - impulse.startPrice);
  if (span === 0) return null;
  const extreme = pullbackAdverseExtreme(bars, impulse.endIndex, breakIndex, bull);
  if (extreme === undefined) return null;
  const travel = bull ? impulse.endPrice - extreme : extreme - impulse.endPrice;
  return travel / span;
}

function heldPriorLeg(
  bull: boolean,
  entryCount: number,
  adverseEnds: readonly number[],
): boolean | null {
  if (entryCount < 2) return null;
  const previous = adverseEnds[entryCount - 2]!;
  const current = adverseEnds[entryCount - 1]!;
  return bull ? current >= previous : current <= previous;
}

function pullbackAdverseExtreme(
  bars: readonly Bar[],
  impulseEndIndex: number,
  breakIndex: number,
  bull: boolean,
): number | undefined {
  const from = impulseEndIndex + 1;
  if (from > breakIndex || from >= bars.length) return undefined;
  let extreme = bull ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY;
  const last = Math.min(breakIndex, bars.length - 1);
  for (let index = from; index <= last; index += 1) {
    const bar = bars[index]!;
    if (bull) {
      if (bar.low < extreme) extreme = bar.low;
    } else if (bar.high > extreme) {
      extreme = bar.high;
    }
  }
  return extreme;
}

function startViolated(bull: boolean, pbExtreme: number, startPrice: number): boolean {
  return bull ? pbExtreme < startPrice : pbExtreme > startPrice;
}

function priorWithTrendLeg(
  legs: readonly SwingLeg[],
  withDir: SwingLeg["direction"],
  currentStartIndex: number,
): SwingLeg | undefined {
  let prior: SwingLeg | undefined;
  for (const leg of legs) {
    if (leg.direction !== withDir) continue;
    if (leg.startIndex >= currentStartIndex) break;
    prior = leg;
  }
  return prior;
}

function scanMajor(
  bars: readonly Bar[],
  legs: readonly SwingLeg[],
  span: MajorSpan,
  entryCount: number,
  tick: number,
): SecondEntryHit[] {
  const last = Math.min(span.end, bars.length - 1);
  if (span.start < 0 || span.start >= last) return [];
  const bull = span.bull;
  let count = 0;
  let inPullback = false;
  let extreme = bull ? bars[span.start]!.high : bars[span.start]!.low;
  let extremeIndex = span.start;
  let pullbackStart = span.start;
  let snapExtreme = extreme;
  let snapExtremeIndex = extremeIndex;
  const adverseEnds: number[] = [];
  const hits: SecondEntryHit[] = [];

  for (let index = span.start + 1; index <= last; index += 1) {
    const prior = bars[index - 1]!;
    const current = bars[index]!;
    const triggered = inPullback && breaksPrior(bull, current, prior, tick);
    if (triggered) {
      count += 1;
      adverseEnds.push(sequenceAdverse(bars, pullbackStart, index - 1, bull));
      if (count === entryCount) {
        const hit = hitAtBreak(
          bars,
          legs,
          span,
          bull,
          index,
          snapExtreme,
          snapExtremeIndex,
          adverseEnds,
          entryCount,
          tick,
        );
        if (hit) hits.push(hit);
      }
      inPullback = false;
    }
    if (makesNewExtreme(bull, current, extreme)) {
      extreme = bull ? current.high : current.low;
      extremeIndex = index;
      count = 0;
      adverseEnds.length = 0;
      inPullback = false;
    } else if (!triggered) {
      if (!inPullback) {
        inPullback = true;
        pullbackStart = index;
        snapExtreme = extreme;
        snapExtremeIndex = extremeIndex;
      }
    }
  }
  return hits;
}

function hitAtBreak(
  bars: readonly Bar[],
  legs: readonly SwingLeg[],
  span: MajorSpan,
  bull: boolean,
  breakIndex: number,
  snapExtreme: number,
  snapExtremeIndex: number,
  adverseEnds: readonly number[],
  entryCount: number,
  tick: number,
): SecondEntryHit | undefined {
  const priorIndex = breakIndex - 1;
  const prior = bars[priorIndex]!;
  const entryPrice = bull ? prior.high + tick : prior.low - tick;
  const { impulse, originStart } = impulseToExtreme(
    bars,
    legs,
    bull,
    span.start,
    snapExtremeIndex,
    snapExtreme,
  );
  const protective = resolveProtectiveImpulse(bars, legs, impulse, bull, breakIndex);
  const direction = bull ? "up" : "down";
  const stop = stopBeyond(
    protective.p1Price,
    direction,
    tick > 0 ? tick : undefined,
  );
  const stopOk = bull ? stop < entryPrice : stop > entryPrice;
  if (!stopOk) return undefined;
  return {
    bull,
    priorIndex,
    breakIndex,
    entryPrice,
    p1Index: protective.p1Index,
    p1Price: protective.p1Price,
    p2Index: protective.p2Index,
    p2Price: protective.p2Price,
    p3Price: bull ? prior.low : prior.high,
    depthRatio: impulseDepthRatio(bars, impulse, breakIndex, bull),
    p1RolledBack: protective.p1Index !== originStart,
    priorLegHeld: heldPriorLeg(bull, entryCount, adverseEnds),
    windowHingeCount: entryCount,
  };
}

function impulseToExtreme(
  bars: readonly Bar[],
  legs: readonly SwingLeg[],
  bull: boolean,
  segmentStart: number,
  extremeIndex: number,
  extremePrice: number,
): { impulse: SwingLeg; originStart: number } {
  const withDir: SwingLeg["direction"] = bull ? "bull" : "bear";
  let leg: SwingLeg | undefined;
  for (const item of legs) {
    if (item.direction !== withDir) continue;
    if (item.endIndex > extremeIndex) break;
    leg = item;
  }
  const originStart = leg?.startIndex ?? segmentStart;
  const originPrice =
    leg?.startPrice ??
    (bull ? bars[segmentStart]!.low : bars[segmentStart]!.high);
  return {
    originStart,
    impulse: {
      direction: withDir,
      startIndex: originStart,
      endIndex: extremeIndex,
      startPrice: originPrice,
      endPrice: extremePrice,
    },
  };
}

function breaksPrior(bull: boolean, current: Bar, prior: Bar, tick: number): boolean {
  return bull ? current.high >= prior.high + tick : current.low <= prior.low - tick;
}

function makesNewExtreme(bull: boolean, current: Bar, extreme: number): boolean {
  return bull ? current.high > extreme : current.low < extreme;
}

function sequenceAdverse(
  bars: readonly Bar[],
  from: number,
  to: number,
  bull: boolean,
): number {
  let extreme = bull ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY;
  const last = Math.min(to, bars.length - 1);
  for (let index = Math.max(0, from); index <= last; index += 1) {
    const item = bars[index]!;
    if (bull) {
      if (item.low < extreme) extreme = item.low;
    } else if (item.high > extreme) extreme = item.high;
  }
  return extreme;
}

function resolveEntryCount(options?: SecondEntryFromPartsOptions): number {
  const raw = options?.entryCount ?? 2;
  if (!Number.isInteger(raw) || raw < 1) {
    throw new TypeError(
      "findSecondEntriesFrom: entryCount must be an integer >= 1",
    );
  }
  return raw;
}

function resolveEntrySwingSpan(options?: SecondEntryFromPartsOptions): number {
  const raw =
    options?.entrySwingSpan !== undefined
      ? options.entrySwingSpan
      : options?.swingSpan !== undefined
        ? options.swingSpan
        : 1;
  if (!Number.isInteger(raw) || raw < 1) {
    throw new TypeError(
      "findSecondEntriesFrom: entrySwingSpan must be an integer >= 1",
    );
  }
  return raw;
}

function resolveTick(tickSize: number | undefined): number {
  if (tickSize === undefined) return 0;
  if (!Number.isFinite(tickSize) || tickSize <= 0) {
    throw new TypeError("findSecondEntriesFrom: tickSize must be a finite number > 0");
  }
  return tickSize;
}

