import { describe, expect, it } from "vitest";
import { classifyBroadChannel } from "../../src/analyze/classifyBroadChannel.js";
import { classifyTightChannel } from "../../src/analyze/classifyTightChannel.js";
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

/** Two short bull legs and one 3-bar pullback. `pullbackLow` sets the retrace. */
function twoLeg(pullbackLow: number): Bar[] {
  return [
    bar(0, 14, 15, 13, 14),
    up(1, 10, 12),
    up(2, 28, 30),
    down(3, 30, 28),
    down(4, 29, 27),
    up(5, pullbackLow, pullbackLow + 2),
    up(6, 30, 32),
    bar(7, 30, 31, 29, 30),
  ];
}

describe("classifyTightChannel", () => {
  it("throws when bars or options are invalid", () => {
    expect(() => classifyTightChannel([])).toThrow(TypeError);
    expect(() => classifyTightChannel(null as unknown as Bar[])).toThrow(TypeError);
    const bars = [bar(0, 1, 2, 0, 1)];
    expect(() => classifyTightChannel(bars, null as unknown as object)).toThrow(TypeError);
    expect(() => classifyTightChannel(bars, { swingSpan: 0 })).toThrow(TypeError);
  });

  it("covers both small trends when the pullback equals twice the average bar", () => {
    const result = classifyTightChannel(twoLeg(26), { swingSpan: 1 });
    expect(result.functionId).toBe("classifyTightChannel");
    expect(result.confidence).toBe(1);
    expect(result.summary).toBe("tight=1; last=tight_bull_channel");
    expect(result.results).toEqual([
      {
        name: "tight_bull_channel",
        range: { start: timeAt(1), end: timeAt(6) },
        levels: [
          { name: "BarHigh", price: 32, time: timeAt(6) },
          { name: "BarLow", price: 10, time: timeAt(1) },
        ],
      },
    ]);
    expect(result.evidence.items[0]).toMatchObject({
      pullbackCount: 1,
      maxPullbackBars: 3,
      maxDepth: 0.2,
      maxPullbackRange: 4,
      averageBarRange: 2,
    });
    expect(classifyBroadChannel(twoLeg(26), { swingSpan: 1 }).results[0]?.name).toBe("unclear");
  });

  it("stays quiet when the pullback is wider than twice the average bar", () => {
    const result = classifyTightChannel(twoLeg(25), { swingSpan: 1 });
    expect(result.confidence).toBe(1);
    expect(result.summary).toBe("tight=0; last=unclear");
    expect(result.results[0]?.name).toBe("unclear");
    expect(result.evidence.items).toEqual([
      {
        pullbackCount: 0,
        maxPullbackBars: 0,
        maxDepth: 0,
        maxPullbackRange: 0,
        averageBarRange: 0,
      },
    ]);
  });
});
