import { describe, expect, it } from "vitest";
import type { Bar } from "../../src/types/bars.js";
import { cycleSnapshot } from "../../src/strategy/cycleSnapshot.js";
import { buildMarketTape } from "../../src/strategy/marketTape.js";
import { reversalSequence } from "../../src/strategy/reversalSequence.js";

const T0 = 1_700_000_000;

function bar(index: number, open: number, high: number, low: number, close: number): Bar {
  return { time: T0 + index * 300, open, high, low, close };
}

function series(count: number, seed: number): Bar[] {
  const bars: Bar[] = [];
  let price = 100;
  let state = seed;
  for (let index = 0; index < count; index += 1) {
    state = (state * 1664525 + 1013904223) % 4294967296;
    const step = (state % 11) - 5;
    const open = price;
    price += step * 0.2;
    const high = Math.max(open, price) + 0.4;
    const low = Math.min(open, price) - 0.4;
    bars.push(bar(index, open, high, low, price));
  }
  return bars;
}

describe("buildMarketTape", () => {
  it("matches cycle and reversal on every prefix", () => {
    const samples = [
      series(48, 7),
      series(36, 11),
      [bar(0, 10, 12, 8, 9), bar(1, 9, 10, 7, 8), bar(2, 8, 11, 8, 10)],
    ];
    for (const bars of samples) {
      const tape = buildMarketTape(bars);
      for (let end = 1; end <= bars.length; end += 1) {
        const prefix = bars.slice(0, end).map((item) => ({ ...item }));
        expect(tape.cycles[end - 1], `cycle ${end}`).toEqual(cycleSnapshot(prefix));
        expect(tape.up[end - 1], `up ${end}`).toEqual(reversalSequence(prefix, "up"));
        expect(tape.down[end - 1], `down ${end}`).toEqual(reversalSequence(prefix, "down"));
      }
    }
  });

  it("reads a stored prefix instead of classifying it again", () => {
    const bars = [
      bar(0, 8.4, 10, 8, 8.6),
      bar(1, 9, 9.3, 8.7, 9.1),
      bar(2, 8.4, 10, 8, 8.6),
      bar(3, 9, 9.3, 8.7, 9.1),
    ];
    buildMarketTape(bars);
    expect(cycleSnapshot(bars)).toEqual({ form: "range", location: "middle" });
    expect(cycleSnapshot(bars, { edgeBand: 0.46 })).toEqual({ form: "range", location: "extreme" });
  });

  it("builds a few hundred bars in one forward pass", () => {
    const bars = series(400, 3);
    const started = performance.now();
    buildMarketTape(bars);
    expect(performance.now() - started).toBeLessThan(1500);
  });
});
