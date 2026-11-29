import { classifyExtremeRetest } from "../analyze/classifyExtremeRetest.js";
import { classifyFollowThrough } from "../analyze/classifyFollowThrough.js";
import { classifyReversalSignal } from "../analyze/classifyReversalSignal.js";
import { classifyTrendlineBreak } from "../analyze/classifyTrendlineBreak.js";
import type { AnalyzeResult } from "../types/analysis.js";
import type { Bar } from "../types/bars.js";
import type { SetupDirection } from "../utils/setupPrices.js";
import { barIndexAt, toTimeString } from "../utils/time.js";
import { readMarketSteps } from "./marketTape.js";
import type { ReversalSteps } from "./resolveTradeConflict.js";

const EMPTY: ReversalSteps = {
  lineBreak: false,
  failedRetest: false,
  signalBar: false,
  followThrough: false,
};

export type ReversalSequenceOptions = {
  swingSpan?: number;
};

/**
 * Which of the four against-trend steps are still true on this prefix.
 * A later with-trend extreme clears all of them.
 */
export function reversalSequence(
  bars: readonly Bar[],
  direction: SetupDirection,
  options?: ReversalSequenceOptions,
): ReversalSteps {
  if (!Array.isArray(bars) || bars.length === 0) {
    throw new TypeError("reversalSequence: bars must be a non-empty array");
  }
  if (direction !== "up" && direction !== "down") {
    throw new TypeError("reversalSequence: direction must be up or down");
  }
  const swingSpan = resolveSwingSpan(options);
  const taped = readMarketSteps(bars, direction, swingSpan);
  if (taped) return taped;
  const list = [...bars];
  const steps = readSteps(list, direction, swingSpan);
  if (!anyStep(steps)) return EMPTY;
  if (renewedExtreme(list, direction, earliestIndex(steps))) return EMPTY;
  return {
    lineBreak: steps.lineBreak.length > 0,
    failedRetest: steps.failedRetest.length > 0,
    signalBar: steps.signalBar.length > 0,
    followThrough: steps.followThrough.length > 0,
  };
}

function readSteps(
  bars: Bar[],
  direction: SetupDirection,
  swingSpan: number,
): Record<keyof ReversalSteps, number[]> {
  const lineName = direction === "up" ? "bear_line_break" : "bull_line_break";
  const retestName = direction === "up" ? "lower_high" : "higher_low";
  const signalName = direction === "up" ? "bear_reversal" : "bull_reversal";
  return {
    lineBreak: indexes(bars, classifyTrendlineBreak(bars, { swingSpan }).results, (item) => item.name === lineName),
    failedRetest: indexes(
      bars,
      classifyExtremeRetest(bars, { swingSpan }).results,
      (item) => item.name === retestName,
    ),
    signalBar: indexes(bars, classifyReversalSignal(bars).results, (item) => item.name === signalName),
    followThrough: indexes(
      bars,
      classifyFollowThrough(bars).results,
      (item) => item.name === "follow_through" && followIsAgainst(item, direction),
    ),
  };
}

function indexes(
  bars: readonly Bar[],
  results: readonly AnalyzeResult[],
  match: (item: AnalyzeResult) => boolean,
): number[] {
  const found: number[] = [];
  for (const item of results) {
    if (!match(item)) continue;
    found.push(barIndexAt(bars, item.range.start, "reversalSequence"));
  }
  return found;
}

function followIsAgainst(item: AnalyzeResult, direction: SetupDirection): boolean {
  const follow = item.levels.find((level) => level.name === "FollowBar");
  const edge = item.levels.find((level) => level.name === "BrokenEdge");
  if (follow === undefined || edge === undefined) return false;
  return direction === "up" ? follow.price < edge.price : follow.price > edge.price;
}

function anyStep(steps: Record<keyof ReversalSteps, number[]>): boolean {
  return (
    steps.lineBreak.length +
      steps.failedRetest.length +
      steps.signalBar.length +
      steps.followThrough.length >
    0
  );
}

function earliestIndex(steps: Record<keyof ReversalSteps, number[]>): number {
  return Math.min(...Object.values(steps).flat());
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

function resolveSwingSpan(options?: ReversalSequenceOptions): number {
  if (options?.swingSpan === undefined) return 2;
  if (!Number.isInteger(options.swingSpan) || options.swingSpan < 1) {
    throw new TypeError("reversalSequence: swingSpan must be an integer >= 1");
  }
  return options.swingSpan;
}
