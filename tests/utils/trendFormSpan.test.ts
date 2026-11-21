import { describe, expect, it } from "vitest";
import type { Bar } from "../../src/types/bars.js";
import { trendFormSegments, trendFormSpans } from "../../src/utils/trendFormSpan.js";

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

function trendUp(index: number, low: number, high: number): Bar {
  const open = low + (high - low) * 0.2;
  const close = low + (high - low) * 0.8;
  return bar(index, open, high, low, close);
}

function trendDown(index: number, high: number, low: number): Bar {
  const open = low + (high - low) * 0.8;
  const close = low + (high - low) * 0.2;
  return bar(index, open, high, low, close);
}

describe("trendFormSpans", () => {
  it("throws when bars or swingSpan are invalid", () => {
    expect(() => trendFormSpans([])).toThrow(TypeError);
    expect(() => trendFormSpans(null as unknown as Bar[])).toThrow(TypeError);
    const bars = [bar(0, 1, 2, 0, 1)];
    expect(() => trendFormSpans(bars, 0)).toThrow(TypeError);
  });

  it("keeps two bull legs when the pullback returns to the prior start", () => {
    const bars = [
      bar(0, 12, 13, 12, 12.5),
      trendUp(1, 10, 14),
      trendUp(2, 11, 16),
      trendUp(3, 12, 18),
      trendUp(4, 13, 20),
      trendDown(5, 19, 16),
      trendDown(6, 17, 13),
      trendDown(7, 14, 10),
      trendUp(8, 12, 16),
      trendUp(9, 13, 19),
      trendUp(10, 14, 22),
      trendUp(11, 15, 24),
      bar(12, 20, 23, 16, 21),
    ];
    const spans = trendFormSpans(bars, 1);
    const bull = spans.find((span) => span.direction === "bull");
    expect(bull?.legs).toHaveLength(2);
    expect(bull?.pullbacks).toHaveLength(1);
    expect(bull?.pullbacks[0]?.depth).toBe(1);
  });

  it("splits when the pullback trades beyond the prior start", () => {
    const bars = [
      bar(0, 12, 13, 12, 12.5),
      trendUp(1, 10, 14),
      trendUp(2, 11, 16),
      trendUp(3, 12, 18),
      trendUp(4, 13, 20),
      trendDown(5, 19, 16),
      trendDown(6, 17, 13),
      trendDown(7, 14, 9),
      trendUp(8, 11, 15),
      trendUp(9, 12, 18),
      trendUp(10, 13, 21),
      trendUp(11, 14, 24),
      bar(12, 20, 23, 16, 21),
    ];
    const spans = trendFormSpans(bars, 1);
    const bulls = spans.filter((span) => span.direction === "bull");
    expect(bulls).toHaveLength(2);
    expect(bulls[0]?.legs).toHaveLength(1);
    expect(bulls[1]?.legs).toHaveLength(1);
  });
});

describe("trendFormSegments", () => {
  it("returns no piece when a leg has fewer than three trend bars and no pullback", () => {
    const bars = [
      bar(0, 5, 6, 4, 5),
      trendUp(1, 3, 5),
      bar(2, 4, 5, 3.5, 4.2),
    ];
    expect(trendFormSegments(bars, 1)).toEqual([]);
  });
});
