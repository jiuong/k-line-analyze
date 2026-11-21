import { describe, expect, it } from "vitest";
import { classifySpike } from "../../src/analyze/classifySpike.js";
import type { Bar } from "../../src/types/bars.js";
import { toTimeString } from "../../src/utils/time.js";

const T0 = 1_700_000_000;

function bar(index: number, open: number, high: number, low: number, close: number): Bar {
  return { time: T0 + index * 60, open, high, low, close };
}

function up(index: number, low: number, high: number): Bar {
  return bar(index, low + (high - low) * 0.2, high, low, low + (high - low) * 0.8);
}

function down(index: number, high: number, low: number): Bar {
  return bar(index, low + (high - low) * 0.8, high, low, low + (high - low) * 0.2);
}

function timeAt(index: number): string {
  return toTimeString(T0 + index * 60);
}

describe("classifySpike", () => {
  it("throws when bars or options are invalid", () => {
    expect(() => classifySpike([])).toThrow(TypeError);
    expect(() => classifySpike(null as unknown as Bar[])).toThrow(TypeError);
    const bars = [bar(0, 1, 2, 0, 1)];
    expect(() => classifySpike(bars, null as unknown as object)).toThrow(TypeError);
    expect(() => classifySpike(bars, { swingSpan: 0 })).toThrow(TypeError);
  });

  it("marks one bull leg of trend bars as a spike", () => {
    const bars = [
      bar(0, 12, 13, 12, 12.5),
      up(1, 10, 14),
      up(2, 11, 16),
      up(3, 12, 18),
      up(4, 13, 20),
      bar(5, 18, 19, 16, 17),
    ];
    const result = classifySpike(bars, { swingSpan: 1 });
    expect(result.functionId).toBe("classifySpike");
    expect(result.confidence).toBe(1);
    expect(result.summary).toBe("spikes=1; last=bull_spike");
    expect(result.results).toEqual([
      {
        name: "bull_spike",
        range: { start: timeAt(1), end: timeAt(4) },
        levels: [
          { name: "BarHigh", price: 20, time: timeAt(4) },
          { name: "BarLow", price: 10, time: timeAt(1) },
        ],
      },
    ]);
    expect(result.evidence.items).toEqual([
      {
        pullbackCount: 0,
        maxPullbackBars: 0,
        maxDepth: 0,
        maxPullbackRange: 0,
        averageBarRange: 5.5,
      },
    ]);
  });

  it("marks a bear leg the same way", () => {
    const bars = [
      bar(0, 16, 16, 14, 15),
      down(1, 20, 16),
      down(2, 18, 14),
      down(3, 16, 12),
      down(4, 14, 10),
      bar(5, 12, 13, 11, 12),
    ];
    const result = classifySpike(bars, { swingSpan: 1 });
    expect(result.summary).toBe("spikes=1; last=bear_spike");
    expect(result.results[0]?.name).toBe("bear_spike");
    expect(result.results[0]?.range).toEqual({ start: timeAt(1), end: timeAt(4) });
  });

  it("marks a later spike after the channel in the same trend", () => {
    const bars = [
      bar(0, 12, 13, 12, 12.4),
      up(1, 10, 14),
      up(2, 12, 18),
      up(3, 16, 24),
      up(4, 22, 30),
      down(5, 29, 27),
      down(6, 28, 26),
      down(7, 27, 25),
      up(8, 26, 28),
      up(9, 27, 32),
      up(10, 30, 36),
      up(11, 34, 40),
      bar(12, 36, 39, 35, 37),
    ];
    const result = classifySpike(bars, { swingSpan: 1 });
    expect(result.summary).toBe("spikes=2; last=bull_spike");
    expect(result.results.map((item) => item.range)).toEqual([
      { start: timeAt(1), end: timeAt(4) },
      { start: timeAt(7), end: timeAt(11) },
    ]);
  });

  it("keeps a two-bar pause inside one spike", () => {
    const bars = [
      bar(0, 12, 13, 12, 12.5),
      up(1, 10, 12),
      up(2, 11, 13),
      up(3, 12, 14),
      up(4, 18, 20),
      down(5, 19, 17),
      down(6, 18, 16),
      up(7, 16, 18),
      up(8, 17, 19),
      up(9, 18, 20),
      up(10, 22, 24),
      bar(11, 22, 23, 21, 22),
    ];
    const result = classifySpike(bars, { swingSpan: 1 });
    expect(result.summary).toBe("spikes=1; last=bull_spike");
    expect(result.results[0]?.range).toEqual({ start: timeAt(1), end: timeAt(10) });
  });

  it("returns unclear when the bars have no spike", () => {
    const bars = [bar(0, 1, 2, 1, 1.5), bar(1, 1.5, 2, 1, 1.6)];
    const result = classifySpike(bars);
    expect(result.confidence).toBe(1);
    expect(result.summary).toBe("spikes=0; last=unclear");
    expect(result.results[0]?.name).toBe("unclear");
    expect(result.results[0]?.levels).toEqual([]);
  });
});
