import { describe, expect, it } from "vitest";
import { classifyBroadChannel } from "../../src/analyze/classifyBroadChannel.js";
import { classifyTightChannel } from "../../src/analyze/classifyTightChannel.js";
import type { Bar } from "../../src/types/bars.js";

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

describe("classifyBroadChannel", () => {
  it("throws when bars or options are invalid", () => {
    expect(() => classifyBroadChannel([])).toThrow(TypeError);
    expect(() => classifyBroadChannel(null as unknown as Bar[])).toThrow(TypeError);
    const bars = [bar(0, 1, 2, 0, 1)];
    expect(() => classifyBroadChannel(bars, null as unknown as object)).toThrow(TypeError);
    expect(() => classifyBroadChannel(bars, { swingSpan: 0 })).toThrow(TypeError);
  });

  it("marks a pullback deeper than 0.382 of the prior leg", () => {
    const bars = [
      bar(0, 14, 15, 13, 14),
      up(1, 10, 12),
      up(2, 18, 20),
      down(3, 20, 18),
      down(4, 19, 17),
      up(5, 16, 18),
      up(6, 20, 22),
      bar(7, 20, 21, 19, 20),
    ];
    const result = classifyBroadChannel(bars, { swingSpan: 1 });
    expect(result.confidence).toBe(1);
    expect(result.summary).toBe("broad=1; last=broad_bull_channel");
    expect(result.results[0]?.name).toBe("broad_bull_channel");
    expect(result.evidence.items[0]).toMatchObject({
      maxDepth: 0.4,
      maxPullbackRange: 4,
      averageBarRange: 2,
    });
    expect(classifyTightChannel(bars, { swingSpan: 1 }).results[0]?.name).toBe("unclear");
  });

  it("marks a pullback longer than five bars", () => {
    const bars = [
      bar(0, 14, 15, 13, 14),
      up(1, 10, 12),
      up(2, 28, 30),
      down(3, 30, 28),
      down(4, 30, 28),
      down(5, 30, 28),
      down(6, 30, 28),
      down(7, 29, 27),
      up(8, 26, 28),
      up(9, 30, 32),
      bar(10, 30, 31, 29, 30),
    ];
    const result = classifyBroadChannel(bars, { swingSpan: 1 });
    expect(result.results[0]?.name).toBe("broad_bull_channel");
    expect(result.evidence.items[0]).toMatchObject({
      maxPullbackBars: 6,
      maxDepth: 0.2,
      maxPullbackRange: 4,
      averageBarRange: 2,
    });
  });

  it("marks two adverse legs inside one pullback", () => {
    const bars = [
      bar(0, 14, 15, 13, 14),
      up(1, 10, 12),
      up(2, 28, 30),
      down(3, 30, 28),
      up(4, 27, 29),
      down(5, 28, 26),
      up(6, 30, 32),
      bar(7, 30, 31, 29, 30),
    ];
    const result = classifyBroadChannel(bars, { swingSpan: 1 });
    expect(result.summary).toBe("broad=1; last=broad_bull_channel");
    expect(result.evidence.items[0]).toMatchObject({
      maxPullbackBars: 3,
      maxDepth: 0.2,
      maxPullbackRange: 4,
      averageBarRange: 2,
    });
    expect(classifyTightChannel(bars, { swingSpan: 1 }).results[0]?.name).toBe("unclear");
  });

  it("returns unclear when the only form is a tight channel", () => {
    const bars = [
      bar(0, 14, 15, 13, 14),
      up(1, 10, 12),
      up(2, 28, 30),
      down(3, 30, 28),
      down(4, 29, 27),
      up(5, 26, 28),
      up(6, 30, 32),
      bar(7, 30, 31, 29, 30),
    ];
    const result = classifyBroadChannel(bars, { swingSpan: 1 });
    expect(result.summary).toBe("broad=0; last=unclear");
    expect(result.results[0]?.name).toBe("unclear");
  });
});
