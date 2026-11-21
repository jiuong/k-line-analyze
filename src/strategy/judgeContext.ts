import type { Bar, TimeString } from "../types/bars.js";
import type { SetupDirection } from "../utils/setupPrices.js";
import { tradeRangeFrom, type TradePosition } from "../utils/setupMeasure.js";
import { toTimeString } from "../utils/time.js";

export type OpinionRelation = "with" | "against";

/** Signal direction matches the open position, or it is the opposite way. */
export function opinionRelation(
  positionDirection: SetupDirection,
  signalDirection: SetupDirection,
): OpinionRelation {
  assertDirection(positionDirection);
  assertDirection(signalDirection);
  return positionDirection === signalDirection ? "with" : "against";
}

/** Entry time plus the result range. Missing `Entry` is not a setup. */
export function entrySetup(item: {
  name: string;
  range: { start: TimeString; end?: TimeString };
  levels: readonly { name: string; time: TimeString }[];
}): { basis: string; signalTime: TimeString; range: { start: TimeString; end?: TimeString } } | undefined {
  const entry = item.levels.find((level) => level.name === "Entry");
  if (!entry) return undefined;
  return {
    basis: item.name,
    signalTime: entry.time,
    range: tradeRangeFrom(item.range),
  };
}

/** Same trade only when basis, signal time, and range all match. */
export function samePosition(
  position: TradePosition,
  signal: {
    basis: string;
    signalTime: TimeString;
    range: { start: TimeString; end?: TimeString };
  },
): boolean {
  return (
    position.basis === signal.basis &&
    position.signalTime === signal.signalTime &&
    position.range.start === signal.range.start &&
    position.range.end === signal.range.end
  );
}

/** The decisive bar is the one being judged. */
export function isDecisiveBar(bar: Bar, decisiveTime: TimeString): boolean {
  return toTimeString(bar.time) === decisiveTime;
}

/** `state.bar` is the last closed bar. A mismatched bar is not judged. */
export function isJudgedBar(state: { bar: Bar; barsThroughClose: readonly Bar[] }): boolean {
  const last = state.barsThroughClose[state.barsThroughClose.length - 1];
  return last !== undefined && toTimeString(last.time) === toTimeString(state.bar.time);
}

/**
 * A long stop is tighter when it is higher. A short stop is tighter when it is lower.
 * A non-finite price is not tighter.
 */
export function isTighterStop(
  direction: SetupDirection,
  currentStop: number,
  nextStop: number,
): boolean {
  assertDirection(direction);
  if (!Number.isFinite(currentStop) || !Number.isFinite(nextStop)) return false;
  return direction === "up" ? nextStop > currentStop : nextStop < currentStop;
}

function assertDirection(direction: SetupDirection): void {
  if (direction !== "up" && direction !== "down") {
    throw new TypeError("judgeContext: direction must be up or down");
  }
}
