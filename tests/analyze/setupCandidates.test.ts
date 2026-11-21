import { describe, expect, it } from "vitest";
import { classifySecondEntry } from "../../src/analyze/classifySecondEntry.js";
import { failedBreakoutCandidates } from "../../src/analyze/measureFailedBreakout.js";
import { measureSecondEntry, secondEntryCandidates } from "../../src/analyze/measureSecondEntry.js";
import { doubleTopBottomCandidates } from "../../src/analyze/measureDoubleTopBottom.js";
import type { AnalysisResult } from "../../src/types/analysis.js";
import type { Bar } from "../../src/types/bars.js";
import { projectMeasuredMove } from "../../src/utils/measuredMove.js";
import { toTimeString } from "../../src/utils/time.js";

const T0 = 1_700_000_000;

function time(index: number): string {
  return toTimeString(T0 + index * 60);
}

function bar(
  index: number,
  open: number,
  high: number,
  low: number,
  close: number,
): Bar {
  return { time: T0 + index * 60, open, high, low, close };
}

function abcBull(): Bar[] {
  return [
    bar(0, 50, 55, 48, 52),
    bar(1, 52, 54, 40, 42),
    bar(2, 22, 35, 20, 34),
    bar(3, 34, 55, 33, 54),
    bar(4, 54, 70, 53, 68),
    bar(5, 66, 67, 58, 59),
    bar(6, 59, 60, 50, 51),
    bar(7, 51, 58, 50.5, 57),
    bar(8, 57, 62, 56, 61),
    bar(9, 60, 61, 54, 55),
    bar(10, 55, 56, 52, 53),
    bar(11, 54, 72, 53, 71),
    bar(12, 71, 80, 70, 79),
    bar(13, 79, 78, 74, 75),
    bar(14, 75, 76, 73, 74),
  ];
}

describe("setup candidates", () => {
  it("matches measureSecondEntry prices and can aim at TP2", () => {
    const bars = abcBull();
    const classified = classifySecondEntry(bars);
    const measured = measureSecondEntry(bars);
    const candidates = secondEntryCandidates(classified);
    expect(candidates.map((item) => item.target)).toEqual(
      measured.trades.map((trade) => trade.target),
    );
    const tp2 = secondEntryCandidates(classified, "TP2");
    expect(tp2[0]?.target).toBe(
      tp2[0]?.targets?.find((level) => level.name === "TP2")?.price,
    );
    expect(tp2[0]?.target).not.toBe(candidates[0]?.target);
  });

  it("uses the requested failed-breakout target", () => {
    const classified: AnalysisResult<{ directions: ["up"] }> = {
      functionId: "classifyFailedBreakout",
      summary: "failedBreakouts=1; last=failed_breakout",
      confidence: 1,
      evidence: { directions: ["up"] },
      results: [
        {
          name: "failed_breakout",
          range: { start: time(0) },
          levels: [
            { name: "Entry", price: 10, time: time(0) },
            { name: "Stop", price: 8, time: time(0) },
            { name: "SignalBar", price: 9, time: time(0) },
            { name: "TP1", price: 11, time: time(0) },
            { name: "TP2", price: 13, time: time(0) },
            { name: "TP3", price: 15, time: time(0) },
          ],
        },
      ],
    };
    expect(failedBreakoutCandidates(classified)[0]?.target).toBe(11);
    expect(failedBreakoutCandidates(classified, "TP2")[0]?.target).toBe(13);
    expect(failedBreakoutCandidates(classified, "TP3")[0]?.target).toBe(15);
  });

  it("projects the double top target from the neckline", () => {
    const classified: AnalysisResult = {
      functionId: "classifyDoubleTopBottom",
      summary: "doubles=1; last=double_top",
      confidence: 1,
      evidence: {},
      results: [
        {
          name: "double_top",
          range: { start: time(0), end: time(3) },
          levels: [
            { name: "Top1", price: 14, time: time(0) },
            { name: "Top2", price: 13, time: time(2) },
            { name: "Neckline", price: 10, time: time(1) },
            { name: "Entry", price: 9, time: time(3) },
            { name: "Stop", price: 14, time: time(2) },
          ],
        },
      ],
    };
    expect(doubleTopBottomCandidates(classified)[0]?.target).toBe(
      projectMeasuredMove(10, 4, "down"),
    );
  });
});
