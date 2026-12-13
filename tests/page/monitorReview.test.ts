import { describe, expect, it } from "vitest";
import { reviewMonitorBars } from "../../src/page/monitorReview.js";
import { runReview } from "../../src/page/reviewModel.js";
import type { Bar } from "../../src/types/bars.js";

const bars: Bar[] = [
  { time: 1_704_067_200, open: 1, high: 2, low: 0.5, close: 1.2 },
  { time: 1_704_070_800, open: 1.2, high: 1.5, low: 1, close: 1.1 },
  { time: 1_704_074_400, open: 1.1, high: 1.4, low: 0.9, close: 1 },
];

describe("reviewMonitorBars", () => {
  it("skips an empty selection without a worker", async () => {
    await expect(reviewMonitorBars(bars, [])).resolves.toEqual([]);
  });

  it("returns the same reports as runReview from the worker thread", async () => {
    const measureIds = ["measureSecondEntry"];
    const reports = await reviewMonitorBars(bars, measureIds);
    expect(reports).toEqual(runReview(bars, { measureIds }).reports);
  }, 20_000);
});
