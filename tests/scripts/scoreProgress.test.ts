import { describe, expect, it } from "vitest";
import {
  estimateEtaMs,
  formatCount,
  formatDuration,
  formatProgressPercent,
  formatSetPhase,
  progressTag,
} from "../../scripts/score-progress.js";

describe("formatDuration", () => {
  it("uses milliseconds below one second", () => {
    expect(formatDuration(0)).toBe("0ms");
    expect(formatDuration(850)).toBe("850ms");
    expect(formatDuration(999)).toBe("999ms");
  });

  it("uses one decimal below one minute", () => {
    expect(formatDuration(1_000)).toBe("1.0s");
    expect(formatDuration(12_340)).toBe("12.3s");
    expect(formatDuration(59_900)).toBe("59.9s");
    expect(formatDuration(59_990)).toBe("1m 00s");
  });

  it("uses minutes and padded seconds", () => {
    expect(formatDuration(60_000)).toBe("1m 00s");
    expect(formatDuration(123_000)).toBe("2m 03s");
  });

  it("adds hours when needed", () => {
    expect(formatDuration(3_723_000)).toBe("1h 02m 03s");
  });

  it("treats negative and non-finite input as zero", () => {
    expect(formatDuration(-5)).toBe("0ms");
    expect(formatDuration(Number.NaN)).toBe("0ms");
  });
});

describe("formatCount", () => {
  it("adds thousands separators", () => {
    expect(formatCount(0)).toBe("0");
    expect(formatCount(11_177)).toBe("11,177");
    expect(formatCount(1_234_567)).toBe("1,234,567");
  });
});

describe("formatProgressPercent", () => {
  it("floors until the run is complete", () => {
    expect(formatProgressPercent(1, 3)).toBe("33%");
    expect(formatProgressPercent(2, 3)).toBe("66%");
    expect(formatProgressPercent(39, 40)).toBe("97%");
  });

  it("shows 100 percent only at the end", () => {
    expect(formatProgressPercent(3, 3)).toBe("100%");
    expect(formatProgressPercent(40, 40)).toBe("100%");
    expect(formatProgressPercent(41, 40)).toBe("100%");
  });

  it("handles an empty or invalid total", () => {
    expect(formatProgressPercent(0, 0)).toBe("0%");
    expect(formatProgressPercent(1, 0)).toBe("0%");
    expect(formatProgressPercent(Number.NaN, 10)).toBe("0%");
  });
});

describe("estimateEtaMs", () => {
  it("scales the finished average to the remaining sets", () => {
    expect(estimateEtaMs(20_000, 2, 10)).toBe(80_000);
    expect(estimateEtaMs(60_000, 3, 7)).toBe(80_000);
  });

  it("is unknown before the first set finishes", () => {
    expect(estimateEtaMs(1_000, 0, 10)).toBeNull();
    expect(estimateEtaMs(0, 1, 10)).toBeNull();
  });

  it("is unknown once every set is done", () => {
    expect(estimateEtaMs(1_000, 10, 10)).toBeNull();
    expect(estimateEtaMs(1_000, 11, 10)).toBeNull();
  });
});

describe("formatSetPhase", () => {
  it("names the classify step", () => {
    expect(formatSetPhase({ phase: "detect" })).toBe("detect");
  });

  it("counts the candidate about to be filtered or settled", () => {
    expect(formatSetPhase({ phase: "filter", index: 12, total: 40 })).toBe("filter 12/40");
    expect(formatSetPhase({ phase: "settle", index: 3, total: 18 })).toBe("settle 3/18");
  });
});

describe("progressTag", () => {
  it("shows only the set position for one case", () => {
    expect(
      progressTag({
        caseIndex: 1,
        caseCount: 1,
        setIndex: 3,
        setCount: 8,
        runIndex: 3,
        runCount: 8,
      }),
    ).toBe("set 3/8");
  });

  it("shows case, set, and overall position for a batch", () => {
    expect(
      progressTag({
        caseIndex: 1,
        caseCount: 2,
        setIndex: 3,
        setCount: 8,
        runIndex: 5,
        runCount: 12,
      }),
    ).toBe("case 1/2 · set 3/8 · run 5/12");
  });
});
