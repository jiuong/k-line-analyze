import { describe, expect, it } from "vitest";
import { armSecondEntrySetups, priceAlreadyThrough } from "../../src/page/armMonitor.js";
import type { Bar } from "../../src/types/bars.js";

function bar(index: number, open: number, high: number, low: number, close: number): Bar {
  return { time: 1_700_000_000 + index * 300, open, high, low, close };
}

describe("armMonitor", () => {
  it("arms high1 on the pullback bar before the break", () => {
    const bars = [
      bar(0, 50, 55, 48, 52),
      bar(1, 52, 54, 40, 42),
      bar(2, 42, 44, 30, 32),
      bar(3, 32, 45, 31, 44),
      bar(4, 44, 60, 43, 58),
      bar(5, 58, 59, 50, 52),
      bar(6, 52, 55, 49, 54),
    ];
    const armed = armSecondEntrySetups(bars, "M5", { entryCount: 1 });
    expect(armed).toHaveLength(1);
    expect(armed[0]?.trade).toMatchObject({ basis: "high1", direction: "up", entry: 55, outcome: "unfilled" });
  });

  it("moves the same high1 to the next bar while the pullback continues", () => {
    const bars = [
      bar(0, 50, 55, 48, 52),
      bar(1, 52, 54, 40, 42),
      bar(2, 42, 44, 30, 32),
      bar(3, 32, 45, 31, 44),
      bar(4, 44, 60, 43, 58),
      bar(5, 58, 59, 50, 52),
      bar(6, 52, 55, 49, 54),
      bar(7, 54, 54.5, 48, 50),
    ];
    const armed = armSecondEntrySetups(bars, "M5", { entryCount: 1 });
    expect(armed).toHaveLength(1);
    expect(armed[0]?.trade).toMatchObject({ basis: "high1", direction: "up", entry: 54.5, outcome: "unfilled" });
  });

  it("does not arm while every bar breaks the prior high", () => {
    const bars = [
      bar(0, 50, 55, 48, 52),
      bar(1, 52, 54, 40, 42),
      bar(2, 42, 44, 30, 32),
      bar(3, 32, 45, 31, 44),
      bar(4, 44, 60, 43, 58),
      bar(5, 58, 62, 57, 61),
      bar(6, 61, 64, 60, 63),
      bar(7, 63, 66, 62, 65),
    ];
    expect(armSecondEntrySetups(bars, "M5", { entryCount: 1 })).toEqual([]);
  });

  it("treats a forming bar through the entry as already passed", () => {
    expect(priceAlreadyThrough({ direction: "up", entry: 9.2 }, { high: 9.1, low: 8.4 })).toBe(false);
    expect(priceAlreadyThrough({ direction: "up", entry: 9.2 }, { high: 9.3, low: 8.4 })).toBe(true);
  });
});
