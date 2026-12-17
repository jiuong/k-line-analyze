import type { Bar } from "../types/bars.js";
import { toTimeString } from "./time.js";

/** One poll of a forming bar. `high` and `low` are the extremes so far. */
export type BarTouchSample = {
  at: number;
  high: number;
  low: number;
};

export type BarTouchPaths = Readonly<Record<string, readonly BarTouchSample[]>>;

let active: BarTouchPaths | undefined;

/** Run `fn` with the poll path visible to `samplesForBar`. */
export function withBarTouchPaths<T>(paths: BarTouchPaths | undefined, fn: () => T): T {
  const previous = active;
  active = paths;
  try {
    return fn();
  } finally {
    active = previous;
  }
}

/**
 * Samples for one bar, in poll order.
 * A bar with no recorded polls is a single sample of its final high and low.
 */
export function samplesForBar(bar: Bar): readonly BarTouchSample[] {
  const recorded = active?.[toTimeString(bar.time)];
  if (recorded !== undefined && recorded.length > 0) return recorded;
  return [{ at: bar.time, high: bar.high, low: bar.low }];
}

/** Append a poll when the forming extremes moved. Identical highs and lows are skipped. */
export function noteBarTouch(
  paths: Map<string, BarTouchSample[]>,
  bar: Bar,
  at: number,
): void {
  const key = toTimeString(bar.time);
  const list = paths.get(key);
  const last = list?.[list.length - 1];
  if (last !== undefined && last.high === bar.high && last.low === bar.low) return;
  const next = list ?? [];
  next.push({ at, high: bar.high, low: bar.low });
  if (list === undefined) paths.set(key, next);
}

/** Drop paths for bars the session no longer holds. */
export function pruneBarTouchPaths(
  paths: Map<string, BarTouchSample[]>,
  bars: readonly Bar[],
): void {
  const live = new Set(bars.map((bar) => toTimeString(bar.time)));
  for (const key of paths.keys()) {
    if (!live.has(key)) paths.delete(key);
  }
}

export function copyBarTouchPaths(
  paths: ReadonlyMap<string, readonly BarTouchSample[]>,
): BarTouchPaths {
  const copy: Record<string, BarTouchSample[]> = {};
  for (const [key, samples] of paths) {
    copy[key] = samples.map((sample) => ({ ...sample }));
  }
  return copy;
}
