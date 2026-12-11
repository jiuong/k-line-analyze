import { timeframeSeconds, type Bar, type TimeFrame } from "../types/bars.js";

/**
 * Bars whose open-to-open window has ended.
 * `nowUnix` is UTC seconds. The still-forming bar stays out.
 */
export function closedBars(
  bars: readonly Bar[],
  timeframe: TimeFrame,
  nowUnix: number,
): Bar[] {
  const span = timeframeSeconds(timeframe);
  return bars.filter((bar) => Number.isFinite(bar.time) && bar.time + span <= nowUnix);
}
