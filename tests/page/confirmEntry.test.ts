import { describe, expect, it } from "vitest";
import { decideEntry, waitReached, withFillPrice } from "../../src/page/confirmEntry.js";
import type { SetupTrade } from "../../src/utils/setupMeasure.js";

const trade = {
  direction: "up" as const,
  signalTime: "2026-12-18T18:00:00Z",
  entry: 10,
  stop: 8,
  target: 14,
};

function bar(time: string, high: number, low: number, close: number) {
  return { time: Math.floor(Date.parse(time) / 1000), open: close, high, low, close };
}

describe("confirmEntry", () => {
  it("waits when the confirmation price has not reached the planned entry", () => {
    expect(
      decideEntry(trade, {
        price: 9.5,
        at: "2026-12-18T17:55:00Z",
        bars: [bar("2026-12-18T17:55:00Z", 9.8, 9.2, 9.5)],
      }),
    ).toEqual({ kind: "wait" });
  });

  it("skips when confirmation happens after price already passed the planned entry", () => {
    expect(
      decideEntry(trade, {
        price: 12,
        at: "2026-12-18T18:15:00Z",
        bars: [bar("2026-12-18T18:00:00Z", 12.4, 9.9, 12)],
      }),
    ).toEqual({ kind: "skip" });
  });

  it("skips when the stop or target was already touched", () => {
    expect(
      decideEntry(trade, {
        price: 12,
        at: "2026-12-18T18:15:00Z",
        bars: [bar("2026-12-18T18:05:00Z", 14.2, 11, 12)],
      }),
    ).toEqual({ kind: "skip" });
  });

  it("fills a waiting setup at the planned entry on a later bar", () => {
    expect(
      waitReached(
        trade,
        {
          price: 10.2,
          at: "2026-12-18T18:00:00Z",
          bars: [bar("2026-12-18T18:00:00Z", 10.4, 9.6, 10.2)],
        },
        "2026-12-18T17:55:00Z",
      ),
    ).toBe("fill");
  });

  it("resizes risk from the fill price to the original stop", () => {
    const filled = withFillPrice(
      {
        basis: "high1",
        direction: "up",
        signalTime: trade.signalTime,
        signalPrice: 12,
        entry: 10,
        stop: 8,
        target: 14,
        risk: 2,
        reward: 4,
        rewardRisk: 2,
        maxRewardRisk: null,
        outcome: "unfilled",
        range: { start: trade.signalTime },
        revisions: [],
        sizeMarks: [],
        workingOrders: [],
        activeStop: 8,
        activeTarget: 14,
        remainingSize: 0,
      } satisfies SetupTrade,
      12,
    );
    expect(filled.entry).toBe(12);
    expect(filled.risk).toBe(4);
    expect(filled.reward).toBe(2);
  });
});
