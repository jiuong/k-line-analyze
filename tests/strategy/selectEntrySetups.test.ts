import { describe, expect, it } from "vitest";
import type { Bar } from "../../src/types/bars.js";
import { selectEntrySetups } from "../../src/strategy/selectEntrySetups.js";

const T0 = 1_700_000_000;

function bar(
  index: number,
  open: number,
  high: number,
  low: number,
  close: number,
): Bar {
  return { time: T0 + index * 60, open, high, low, close };
}

function bullLeg(): Bar[] {
  return [
    bar(0, 50, 55, 48, 52),
    bar(1, 52, 54, 40, 42),
    bar(2, 42, 44, 30, 32),
    bar(3, 32, 45, 31, 44),
    bar(4, 44, 300, 43, 58),
    bar(5, 58, 59, 50, 52),
    bar(6, 52, 55, 49, 54),
  ];
}

/** Bull impulse, ABC pullback, then a higher high. Last close is 74. */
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

function breakoutMode(): Bar[] {
  return Array.from({ length: 22 }, (_, index) => {
    const step = index === 10 ? bar(index, 0.5, 1.2, 0.5, 0.7) : bar(index, 0.3, 2, 0, 0.8);
    return { ...step, time: T0 - 10_000 + index * 60 };
  });
}

function pivot(index: number, high: number, low: number, close = (high + low) / 2): Bar {
  return { time: T0 + index * 60, open: low, high, low, close };
}

/** Double top that closes through the neckline. Last close is 4, above a 0–2 range. */
function brokenDoubleTop(): Bar[] {
  const peaks = [20, 20];
  const valleys = [5, 8];
  const bars: Bar[] = [pivot(0, 10, 8)];
  for (let index = 0; index < peaks.length; index += 1) {
    const peak = peaks[index]!;
    const valley = valleys[index]!;
    bars.push(pivot(bars.length, peak, peak - 2));
    bars.push(pivot(bars.length, valley + 2, valley));
  }
  bars.push(pivot(bars.length, 6, 3, 4));
  return bars;
}

describe("selectEntrySetups", () => {
  it("throws when bars or config are invalid", () => {
    const bars = bullLeg();
    expect(() => selectEntrySetups([], bars)).toThrow(TypeError);
    expect(() => selectEntrySetups(bars, [])).toThrow(TypeError);
    expect(() => selectEntrySetups(bars, bars, { nearRatio: 2 })).toThrow(TypeError);
    expect(() =>
      selectEntrySetups(bars, bars, {
        rules: [
          {
            id: "bad",
            regime: "bull_trend",
            location: "middle",
            family: "trend",
            setups: ["not-a-setup" as "wedge"],
            direction: "long",
          },
        ],
      }),
    ).toThrow(TypeError);
  });

  it("keeps the bull second entry when price is away from the higher high", () => {
    const plan = selectEntrySetups(bullLeg(), abcBull(), { swingSpan: 1 });

    expect(plan.regime).toBe("bull_trend");
    expect(plan.location).not.toBe("near_high");
    expect(plan.family).toBe("trend");
    expect(plan.ruleId).toBe("bull-away-high");
    const high2 = plan.setups.find((setup) => setup.result.name === "high2");
    expect(high2?.direction).toBe("up");
    expect(high2?.result.levels.find((level) => level.name === "Entry")?.price).toBe(56);
    expect(plan.setups.every((setup) => setup.direction === "up")).toBe(true);
    expect(plan.setups.every((setup) => setup.result.levels.some((level) => level.name === "Entry"))).toBe(
      true,
    );
    expect(plan.summary).toContain("family=trend");
    expect(plan.summary).toContain("higher=H1");
    expect(plan.summary).toContain("entry=M5");
  });

  it("keeps only short range setups when price is near the higher high", () => {
    const entry = brokenDoubleTop();
    const plan = selectEntrySetups(breakoutMode(), entry, { swingSpan: 1 });

    expect(plan.regime).toBe("trading_range");
    expect(plan.location).toBe("near_high");
    expect(plan.family).toBe("range");
    expect(plan.ruleId).toBe("range-near-high");
    expect(plan.setups.length).toBeGreaterThan(0);
    expect(plan.setups.every((setup) => setup.direction === "down")).toBe(true);
    expect(plan.setups.some((setup) => setup.result.name === "double_top")).toBe(true);
  });

  it("selects nothing in the middle of a higher range", () => {
    const higher = breakoutMode();
    const entry = [pivot(0, 1.2, 0.8, 1)];
    entry[0]!.time = higher[higher.length - 1]!.time;
    const plan = selectEntrySetups(higher, entry);

    expect(plan.regime).toBe("trading_range");
    expect(plan.location).toBe("middle");
    expect(plan.family).toBe("none");
    expect(plan.ruleId).toBe("range-middle");
    expect(plan.setups).toEqual([]);
    expect(plan.summary).toContain("setups=0");
  });

  it("ignores higher bars that open after the entry decision", () => {
    const higher = [
      ...bullLeg(),
      bar(30, 300, 310, 5, 10),
      bar(31, 10, 12, 1, 2),
      bar(32, 2, 4, 0, 1),
    ];
    const entry = abcBull();
    const plan = selectEntrySetups(higher, entry, { swingSpan: 1 });

    expect(entry[entry.length - 1]!.time < higher[bullLeg().length]!.time).toBe(true);
    expect(plan.regime).toBe("bull_trend");
    expect(plan.family).toBe("trend");
  });
});
