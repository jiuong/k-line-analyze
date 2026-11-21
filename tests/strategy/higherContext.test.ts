import { describe, expect, it } from "vitest";
import type { Bar } from "../../src/types/bars.js";
import { readHigherContext } from "../../src/strategy/higherContext.js";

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

/** Bull leg confirmed by two later bars. End price is the swing high. */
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

/** Bull then a covering bear. Last bar sits in the bear trend. */
function bullThenBear(): Bar[] {
  return [
    bar(0, 50, 55, 48, 52),
    bar(1, 52, 54, 40, 42),
    bar(2, 42, 44, 30, 32),
    bar(3, 32, 50, 31, 48),
    bar(4, 48, 60, 47, 58),
    bar(5, 58, 59, 40, 42),
    bar(6, 42, 43, 25, 28),
    bar(7, 28, 30, 25, 26),
    bar(8, 26, 27, 18, 20),
    bar(9, 20, 22, 17, 19),
  ];
}

/** Tight overlap whose range includes the last bar. */
function breakoutMode(): Bar[] {
  return Array.from({ length: 22 }, (_, index) =>
    index === 10 ? bar(index, 0.5, 1.2, 0.5, 0.7) : bar(index, 0.3, 2, 0, 0.8),
  );
}

function entryAt(time: number, close: number): Bar[] {
  return [{ time, open: close, high: close, low: close, close }];
}

describe("readHigherContext", () => {
  it("throws when bars or nearRatio are invalid", () => {
    const bars = bullLeg();
    expect(() => readHigherContext([], bars)).toThrow(TypeError);
    expect(() => readHigherContext(bars, [])).toThrow(TypeError);
    expect(() => readHigherContext(bars, bars, { nearRatio: 0 })).toThrow(TypeError);
    expect(() => readHigherContext(bars, bars, { swingSpan: 0 })).toThrow(TypeError);
  });

  it("reads a bull trend and a close near its low", () => {
    const higher = bullLeg();
    const context = readHigherContext(higher, entryAt(higher[6]!.time, 40), { swingSpan: 1 });

    expect(context.regime).toBe("bull_trend");
    expect(context.sourceLabel).toBe("bull_trend");
    expect(context.extremes?.low.price).toBe(30);
    expect(context.extremes?.high.price).toBe(300);
    expect(context.location).toBe("near_low");
  });

  it("reads a range and a close near its high", () => {
    const higher = breakoutMode();
    const context = readHigherContext(higher, entryAt(higher[21]!.time, 2));

    expect(context.regime).toBe("trading_range");
    expect(context.extremes?.high.price).toBeGreaterThan(context.extremes?.low.price ?? 0);
    expect(context.location).toBe("near_high");
  });

  it("calls the middle of a range middle", () => {
    const higher = breakoutMode();
    const high = 2;
    const low = 0;
    const context = readHigherContext(higher, entryAt(higher[21]!.time, (high + low) / 2));

    expect(context.regime).toBe("trading_range");
    expect(context.location).toBe("middle");
  });

  it("drops higher bars that open after the entry decision", () => {
    const series = bullThenBear();
    const clipped = readHigherContext(series, entryAt(series[6]!.time, 50), { swingSpan: 1 });
    const full = readHigherContext(series, entryAt(series[9]!.time, 19), { swingSpan: 1 });

    expect(clipped.regime).toBe("bull_trend");
    expect(full.regime).toBe("bear_trend");
  });

  it("returns unclear when every higher bar is after the decision", () => {
    const higher = bullLeg();
    const context = readHigherContext(higher, entryAt(higher[0]!.time - 60, 40), { swingSpan: 1 });

    expect(context).toEqual({
      regime: "unclear",
      location: "middle",
      extremes: null,
      sourceLabel: null,
    });
  });
});
