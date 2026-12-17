import type { ReviewRunOptions } from "./reviewModel.js";
import { runReview } from "./reviewModel.js";
import type { Bar } from "../types/bars.js";
import type { BarTouchPaths } from "../utils/barTouchPath.js";
import { withBarTouchPaths } from "../utils/barTouchPath.js";
import type { SetupReport } from "../utils/setupMeasure.js";

export type MonitorReviewRequest = {
  id: number;
  bars: Bar[];
  measureIds: string[];
  options?: ReviewRunOptions;
  touchPaths?: BarTouchPaths;
};

/** Closed bars only. An empty selection or an empty series scans nothing. */
export function reviewClosedBars(
  bars: readonly Bar[],
  measureIds: readonly string[],
  options?: ReviewRunOptions,
  touchPaths?: BarTouchPaths,
): SetupReport[] {
  if (measureIds.length === 0 || bars.length === 0) return [];
  return withBarTouchPaths(touchPaths, () => runReview(bars, { measureIds }, options).reports);
}
