import { describe, expect, it } from "vitest";
import { wedgeCandidates } from "../../src/analyze/measureWedge.js";
import type { AnalysisResult } from "../../src/types/analysis.js";
import type { Bar } from "../../src/types/bars.js";
import { planManager } from "../../src/utils/planManage.js";
import { scanTrade } from "../../src/utils/setupMeasure.js";
import { toTimeString } from "../../src/utils/time.js";

const T0 = 1_700_000_000;

function time(index: number): string {
  return toTimeString(T0 + index * 60);
}

function bar(index: number, high: number, low: number, close = (high + low) / 2): Bar {
  return { time: T0 + index * 60, open: low, high, low, close };
}

describe("planManager", () => {
  it("sells half at 1R on the bar that trades it", () => {
    const manager = planManager({ scaleOutAtR: 1, scaleOutFraction: 0.5 });
    const scan = scanTrade(
      [bar(0, 10, 9), bar(1, 12, 10.2, 11.5), bar(2, 10.5, 7.5, 8)],
      {
        direction: "up",
        entry: 10,
        stop: 8,
        target: 16,
        entryTime: time(0),
        manager,
      },
    );
    expect(scan.sizeMarks[0]).toMatchObject({ price: 12, size: 0.5, remaining: 0.5 });
    expect(scan.status).toBe("loss");
    expect(scan.remainingSize).toBe(0);
  });

  it("moves the stop to entry after 0.5R, from the next bar", () => {
    const manager = planManager({ breakevenAtR: 0.5 });
    const scan = scanTrade(
      [bar(0, 10, 9), bar(1, 11.2, 10.2, 11), bar(2, 10.4, 9.5, 9.8)],
      {
        direction: "up",
        entry: 10,
        stop: 8,
        target: 16,
        entryTime: time(0),
        manager,
      },
    );
    expect(scan.revisions).toEqual([{ time: time(2), stop: 10, target: 16 }]);
    expect(scan.status).toBe("loss");
    expect(scan.activeStop).toBe(10);
  });
});

describe("wedgeCandidates minRewardRisk", () => {
  it("drops a wedge whose target is shorter than its stop", () => {
    const classified = {
      functionId: "classifyWedge",
      results: [
        {
          name: "wedge_top",
          range: { start: time(0), end: time(1) },
          levels: [
            { name: "Entry", price: 10, time: time(1) },
            { name: "Stop", price: 12, time: time(0) },
            { name: "Target", price: 9, time: time(1) },
          ],
        },
      ],
      summary: "wedge",
      confidence: 1,
      evidence: { items: [] },
    } as AnalysisResult<{ items: [] }>;
    expect(wedgeCandidates(classified)).toHaveLength(1);
    expect(wedgeCandidates(classified, { minRewardRisk: 1 })).toEqual([]);
  });
});
