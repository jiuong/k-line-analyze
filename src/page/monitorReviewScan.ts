import type { ReviewRunOptions } from "./reviewModel.js";
import { runReview } from "./reviewModel.js";
import type { Bar } from "../types/bars.js";
import type { SetupReport } from "../utils/setupMeasure.js";

export type MonitorReviewRequest = {
  id: number;
  bars: Bar[];
  measureIds: string[];
  options?: ReviewRunOptions;
};

/** Closed bars only. An empty selection or an empty series scans nothing. */
export function reviewClosedBars(
  bars: readonly Bar[],
  measureIds: readonly string[],
  options?: ReviewRunOptions,
): SetupReport[] {
  if (measureIds.length === 0 || bars.length === 0) return [];
  return runReview(bars, { measureIds }, options).reports;
}
