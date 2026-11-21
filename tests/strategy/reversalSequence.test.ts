import { describe, expect, it } from "vitest";
import { classifyTrendlineBreak } from "../../src/analyze/classifyTrendlineBreak.js";
import type { Bar } from "../../src/types/bars.js";
import { reversalSequence } from "../../src/strategy/reversalSequence.js";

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

function flat(prices: number[]): Bar[] {
  return prices.map((price, index) => bar(index, price, price, price, price));
}

describe("reversalSequence", () => {
  it("throws when bars or direction is invalid", () => {
    expect(() => reversalSequence([], "up")).toThrow(TypeError);
    expect(() => reversalSequence([bar(0, 1, 2, 0, 1)], "sideways" as "up")).toThrow(/direction/);
    expect(() => reversalSequence([bar(0, 1, 2, 0, 1)], "up", { swingSpan: 0 })).toThrow(/swingSpan/);
  });

  it("keeps an earlier bear line break for a long", () => {
    const bars = [...flat([10, 1, 4, 2, 6, 3]), bar(6, 1, 4, 1, 2)];
    expect(reversalSequence(bars, "up", { swingSpan: 1 }).lineBreak).toBe(true);
    expect(reversalSequence(bars, "down", { swingSpan: 1 }).lineBreak).toBe(false);
  });

  it("clears every step after the long makes a new high", () => {
    const bars = [...flat([10, 1, 4, 2, 6, 3]), bar(6, 1, 4, 1, 2), bar(7, 11, 11, 10.5, 10.8)];
    expect(classifyTrendlineBreak(bars, { swingSpan: 1 }).results.some((item) => item.name === "bear_line_break")).toBe(true);
    expect(reversalSequence(bars, "up", { swingSpan: 1 })).toEqual({
      lineBreak: false,
      failedRetest: false,
      signalBar: false,
      followThrough: false,
    });
  });

  it("reads a higher low as a failed retest against a short", () => {
    const centers = [8, 2, 10, 4, 9, 3, 11, 5];
    const bars = centers.map((price, index) => bar(index, price, price + 2, price - 2, price));
    const steps = reversalSequence(bars, "down", { swingSpan: 1 });
    expect(steps.failedRetest).toBe(true);
    expect(reversalSequence(bars, "up", { swingSpan: 1 }).failedRetest).toBe(false);
  });

  it("reads a bull reversal as the signal against a short", () => {
    const bars = [bar(0, 10, 12, 8, 9), bar(1, 9, 10, 7, 8), bar(2, 8, 11, 8, 10)];
    expect(reversalSequence(bars, "down").signalBar).toBe(true);
    expect(reversalSequence(bars, "up").signalBar).toBe(false);
  });
});
