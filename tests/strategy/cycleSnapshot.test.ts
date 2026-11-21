import { describe, expect, it } from "vitest";
import type { Bar } from "../../src/types/bars.js";
import { cycleSnapshot } from "../../src/strategy/cycleSnapshot.js";

const T0 = 1_700_000_000;

function bar(index: number, open: number, high: number, low: number, close: number): Bar {
  return { time: T0 + index * 60, open, high, low, close };
}

describe("cycleSnapshot", () => {
  it("throws when bars or the edge band is invalid", () => {
    expect(() => cycleSnapshot([])).toThrow(TypeError);
    expect(() => cycleSnapshot(null as unknown as Bar[])).toThrow(TypeError);
    const bars = [bar(0, 1, 2, 0, 1)];
    expect(() => cycleSnapshot(bars, { swingSpan: 0 })).toThrow(/swingSpan/);
    expect(() => cycleSnapshot(bars, { edgeBand: 0.5 })).toThrow(/edgeBand/);
  });

  it("reads barbwire as a range and uses the edge band", () => {
    const bars = [
      bar(0, 8.4, 10, 8, 8.6),
      bar(1, 9, 9.3, 8.7, 9.1),
      bar(2, 8.4, 10, 8, 8.6),
      bar(3, 9, 9.3, 8.7, 9.1),
    ];
    expect(cycleSnapshot(bars)).toEqual({ form: "range", location: "middle" });
    expect(cycleSnapshot(bars, { edgeBand: 0.46 })).toEqual({ form: "range", location: "extreme" });
  });

  it("falls back to a swing middle when no structure contains the last bar", () => {
    const bars = [bar(0, 10, 10, 10, 10), bar(1, 10, 10, 10, 10), bar(2, 10, 10, 10, 10)];
    expect(cycleSnapshot(bars)).toEqual({ form: "swing", location: "middle" });
  });
});
