import { describe, expect, it } from "vitest";
import { closedBars } from "../../src/page/closedBars.js";
import type { Bar } from "../../src/types/bars.js";

const T0 = 1_700_000_000;

function bar(index: number): Bar {
  return {
    time: T0 + index * 60,
    open: 1,
    high: 2,
    low: 0,
    close: 1,
  };
}

describe("closedBars", () => {
  it("drops the bar that is still forming", () => {
    const bars = [bar(0), bar(1)];
    expect(closedBars(bars, "M1", T0 + 60).map((item) => item.time)).toEqual([T0]);
    expect(closedBars(bars, "M1", T0 + 119)).toEqual([bar(0)]);
    expect(closedBars(bars, "M1", T0 + 120).map((item) => item.time)).toEqual([
      T0,
      T0 + 60,
    ]);
  });
});
