import { describe, expect, it } from "vitest";
import type { Bar } from "../../src/types/bars.js";
import {
  measureReport,
  rewardRisk,
  tradeCashPnl,
  tradeExitFromResult,
  tradePositionFromCandidate,
  resolveOutcome,
  resolveTradeResult,
  scanTrade,
  scoreTradeStats,
  summarizeTrades,
  type SetupCandidate,
  type SetupTrade,
} from "../../src/utils/setupMeasure.js";
import { toTimeString } from "../../src/utils/time.js";
import { withBarTouchPaths } from "../../src/utils/barTouchPath.js";

const T0 = 1_700_000_000;

function bar(index: number, high: number, low: number, close = (high + low) / 2): Bar {
  return { time: T0 + index * 60, open: close, high, low, close };
}

function time(index: number): string {
  return toTimeString(T0 + index * 60);
}

function trade(partial: Partial<SetupTrade> & Pick<SetupTrade, "basis" | "outcome">): SetupTrade {
  return {
    direction: "up",
    signalTime: time(0),
    signalPrice: 10,
    entry: 10,
    stop: 8,
    target: 14,
    risk: 2,
    reward: 4,
    rewardRisk: 2,
    maxRewardRisk: null,
    range: { start: time(0), end: time(2) },
    revisions: [],
    sizeMarks: [],
    workingOrders: [],
    activeStop: 8,
    activeTarget: 14,
    remainingSize: partial.outcome === "open" ? 1 : 0,
    ...partial,
  };
}

describe("rewardRisk", () => {
  it("returns risk, reward, and the ratio", () => {
    expect(rewardRisk(10, 8, 14)).toEqual({ risk: 2, reward: 4, rewardRisk: 2 });
    expect(rewardRisk(10, 12, 6)).toEqual({ risk: 2, reward: 4, rewardRisk: 2 });
  });

  it("leaves rewardRisk null when risk is zero", () => {
    expect(rewardRisk(10, 10, 14)).toEqual({ risk: 0, reward: 4, rewardRisk: null });
  });

  it("throws when a price is not finite", () => {
    expect(() => rewardRisk(Number.NaN, 8, 14)).toThrow(TypeError);
    expect(() => rewardRisk(10, Number.POSITIVE_INFINITY, 14)).toThrow(TypeError);
  });
});

describe("resolveOutcome", () => {
  it("marks win when the target is touched first after fill", () => {
    const bars = [bar(0, 10, 9), bar(1, 10.5, 9.5), bar(2, 15, 10)];
    expect(
      resolveOutcome(bars, {
        direction: "up",
        entry: 10,
        stop: 8,
        target: 14,
        entryTime: time(0),
      }),
    ).toBe("win");
  });

  it("marks loss when the stop is touched first after fill", () => {
    const bars = [bar(0, 10, 9), bar(1, 10.5, 9.5), bar(2, 10, 7)];
    expect(
      resolveOutcome(bars, {
        direction: "up",
        entry: 10,
        stop: 8,
        target: 14,
        entryTime: time(0),
      }),
    ).toBe("loss");
  });

  it("marks loss when the same bar covers stop and target", () => {
    const bars = [bar(0, 10, 9), bar(1, 10.5, 9.5), bar(2, 15, 7)];
    expect(
      resolveOutcome(bars, {
        direction: "up",
        entry: 10,
        stop: 8,
        target: 14,
        entryTime: time(0),
      }),
    ).toBe("loss");
  });

  it("marks loss when the fill bar also covers the stop", () => {
    const bars = [bar(0, 10, 9), bar(1, 11, 7)];
    expect(
      resolveOutcome(bars, {
        direction: "up",
        entry: 10,
        stop: 8,
        target: 14,
        entryTime: time(0),
      }),
    ).toBe("loss");
  });

  it("orders touches inside the entry bar by poll samples", () => {
    const bars = [bar(0, 11, 7)];
    const prices = {
      direction: "up" as const,
      entry: 10,
      stop: 8,
      target: 14,
      entryTime: time(0),
    };
    const stopFirst = withBarTouchPaths(
      { [time(0)]: [{ at: 1, high: 9.5, low: 7 }, { at: 2, high: 11, low: 7 }] },
      () => resolveOutcome(bars, prices),
    );
    const entryFirst = withBarTouchPaths(
      { [time(0)]: [{ at: 1, high: 11, low: 9 }, { at: 2, high: 11, low: 7 }] },
      () => resolveOutcome(bars, prices),
    );
    const targetFirst = withBarTouchPaths(
      { [time(0)]: [{ at: 1, high: 15, low: 9.5 }, { at: 2, high: 15, low: 7 }] },
      () => resolveOutcome(bars, prices),
    );
    expect(stopFirst).toBe("unfilled");
    expect(entryFirst).toBe("loss");
    expect(targetFirst).toBe("win");
  });

  it("marks loss when the entry bar fills and a later bar hits the stop", () => {
    const bars = [bar(0, 11, 9.5), bar(1, 10.2, 7)];
    expect(
      resolveOutcome(bars, {
        direction: "up",
        entry: 10,
        stop: 8,
        target: 14,
        entryTime: time(0),
      }),
    ).toBe("loss");
  });

  it("marks unfilled when the stop is hit before entry", () => {
    const bars = [bar(0, 9.4, 9), bar(1, 9.5, 7), bar(2, 12, 10)];
    expect(
      resolveOutcome(bars, {
        direction: "up",
        entry: 10,
        stop: 8,
        target: 14,
        entryTime: time(0),
      }),
    ).toBe("unfilled");
  });

  it("marks unfilled when entry is never touched", () => {
    const bars = [bar(0, 9.5, 9), bar(1, 9.8, 9.2), bar(2, 9.7, 9.1)];
    expect(
      resolveOutcome(bars, {
        direction: "up",
        entry: 10,
        stop: 8,
        target: 14,
        entryTime: time(0),
      }),
    ).toBe("unfilled");
  });

  it("marks open when filled but neither stop nor target is touched", () => {
    const bars = [bar(0, 10, 9), bar(1, 10.5, 9.5), bar(2, 11, 10)];
    expect(
      resolveOutcome(bars, {
        direction: "up",
        entry: 10,
        stop: 8,
        target: 14,
        entryTime: time(0),
      }),
    ).toBe("open");
  });

  it("resolves a down trade the same way", () => {
    const bars = [bar(0, 11, 10), bar(1, 10.5, 9.5), bar(2, 9, 5)];
    expect(
      resolveOutcome(bars, {
        direction: "down",
        entry: 10,
        stop: 12,
        target: 6,
        entryTime: time(0),
      }),
    ).toBe("win");
  });

  it("throws when entryTime is missing from bars", () => {
    const bars = [bar(0, 10, 9)];
    expect(() =>
      resolveOutcome(bars, {
        direction: "up",
        entry: 10,
        stop: 8,
        target: 14,
        entryTime: time(9),
      }),
    ).toThrow(/entryTime is not in bars/);
  });

  it("throws when stop is on the wrong side of entry", () => {
    const bars = [bar(0, 10, 9)];
    expect(() =>
      resolveOutcome(bars, {
        direction: "up",
        entry: 10,
        stop: 11,
        target: 14,
        entryTime: time(0),
      }),
    ).toThrow(TypeError);
    expect(() =>
      resolveOutcome(bars, {
        direction: "down",
        entry: 10,
        stop: 9,
        target: 6,
        entryTime: time(0),
      }),
    ).toThrow(TypeError);
  });

  it("throws when bars is not an array", () => {
    expect(() =>
      resolveOutcome(null as unknown as Bar[], {
        direction: "up",
        entry: 10,
        stop: 8,
        target: 14,
        entryTime: time(0),
      }),
    ).toThrow(TypeError);
  });
});

describe("resolveTradeResult maxFavorable", () => {
  it("tracks max favorable excursion on a win", () => {
    const bars = [bar(0, 10, 9), bar(1, 12, 9.5), bar(2, 15, 11)];
    expect(
      resolveTradeResult(bars, {
        direction: "up",
        entry: 10,
        stop: 8,
        target: 14,
        entryTime: time(0),
      }),
    ).toMatchObject({ outcome: "win", maxFavorable: 5, exitTime: time(2) });
  });

  it("tracks max favorable before a loss", () => {
    const bars = [bar(0, 10, 9), bar(1, 13, 9.5), bar(2, 12, 7)];
    expect(
      resolveTradeResult(bars, {
        direction: "up",
        entry: 10,
        stop: 8,
        target: 14,
        entryTime: time(0),
      }),
    ).toMatchObject({ outcome: "loss", maxFavorable: 3, exitTime: time(2) });
  });

  it("includes the exit bar when stop and target hit together", () => {
    const bars = [bar(0, 10, 9), bar(1, 10.5, 9.5), bar(2, 15, 7)];
    expect(
      resolveTradeResult(bars, {
        direction: "up",
        entry: 10,
        stop: 8,
        target: 14,
        entryTime: time(0),
      }),
    ).toMatchObject({ outcome: "loss", maxFavorable: 5, exitTime: time(2) });
  });

  it("leaves maxFavorable at 0 when unfilled", () => {
    const bars = [bar(0, 9.5, 9), bar(1, 9.4, 7)];
    expect(
      resolveTradeResult(bars, {
        direction: "up",
        entry: 10,
        stop: 8,
        target: 14,
        entryTime: time(0),
      }),
    ).toMatchObject({ outcome: "unfilled", maxFavorable: 0, remainingSize: 0 });
  });

  it("tracks open trades through the end of the series", () => {
    const bars = [bar(0, 10, 9), bar(1, 11, 9.5), bar(2, 12.5, 10)];
    expect(
      resolveTradeResult(bars, {
        direction: "up",
        entry: 10,
        stop: 8,
        target: 14,
        entryTime: time(0),
      }),
    ).toMatchObject({ outcome: "open", maxFavorable: 2.5, exitTime: time(2) });
  });
});

describe("settleSetup maxRewardRisk", () => {
  it("stores maxRewardRisk as maxFavorable / risk on a filled trade", () => {
    const bars = [bar(0, 10, 9), bar(1, 12, 9.5), bar(2, 15, 11)];
    const report = measureReport("measureSecondEntry", bars, [
      {
        basis: "high1",
        direction: "up",
        signalTime: time(0),
        signalPrice: 10,
        entry: 10,
        stop: 8,
        target: 14,
        entryTime: time(0),
        range: { start: time(0) },
      },
    ]);
    expect(report.trades[0]).toMatchObject({
      outcome: "win",
      risk: 2,
      maxRewardRisk: 2.5,
    });
  });

  it("leaves maxRewardRisk null when unfilled", () => {
    const bars = [bar(0, 9.5, 9), bar(1, 9.4, 7)];
    const report = measureReport("measureSecondEntry", bars, [
      {
        basis: "high1",
        direction: "up",
        signalTime: time(0),
        signalPrice: 10,
        entry: 10,
        stop: 8,
        target: 14,
        entryTime: time(0),
        range: { start: time(0) },
      },
    ]);
    expect(report.trades[0]).toMatchObject({
      outcome: "unfilled",
      maxRewardRisk: null,
    });
  });
});

describe("summarizeTrades", () => {
  it("keeps byBasis win rates independent", () => {
    const trades: SetupTrade[] = [
      trade({ basis: "high2", outcome: "win", rewardRisk: 2 }),
      trade({ basis: "high2", outcome: "loss", rewardRisk: 1 }),
      trade({ basis: "failed_breakout", outcome: "win", rewardRisk: 3 }),
      trade({ basis: "failed_breakout", outcome: "win", rewardRisk: 1 }),
      trade({ basis: "failed_breakout", outcome: "open", rewardRisk: 2 }),
      trade({ basis: "high2", outcome: "unfilled", rewardRisk: null }),
    ];
    const { stats, byBasis } = summarizeTrades(trades);
    expect(stats).toEqual({
      count: 6,
      filled: 5,
      wins: 3,
      losses: 1,
      open: 1,
      unfilled: 1,
      winRate: 0.75,
      avgRewardRisk: 1.75,
    });
    expect(byBasis.high2).toEqual({
      count: 3,
      filled: 2,
      wins: 1,
      losses: 1,
      open: 0,
      unfilled: 1,
      winRate: 0.5,
      avgRewardRisk: 1.5,
    });
    expect(byBasis.failed_breakout).toEqual({
      count: 3,
      filled: 3,
      wins: 2,
      losses: 0,
      open: 1,
      unfilled: 0,
      winRate: 1,
      avgRewardRisk: 2,
    });
  });

  it("leaves winRate null when there are no decided trades", () => {
    const { stats } = summarizeTrades([
      trade({ basis: "a", outcome: "open" }),
      trade({ basis: "a", outcome: "unfilled", rewardRisk: null }),
    ]);
    expect(stats.winRate).toBeNull();
    expect(stats.avgRewardRisk).toBeNull();
  });

  it("keeps an unordered target out of the win-rate stats", () => {
    const report = measureReport("measureSecondEntry", [bar(0, 12, 8), bar(1, 12, 8)], [
      {
        basis: "high1",
        direction: "up",
        signalTime: time(0),
        signalPrice: 11,
        entry: 12,
        stop: 9,
        target: 10,
        entryTime: time(0),
        range: { start: time(0) },
      },
    ]);
    expect(report.trades).toEqual([]);
    expect(report.invalid).toEqual([
      {
        basis: "high1",
        direction: "up",
        signalTime: time(0),
        signalPrice: 11,
        entry: 12,
        stop: 9,
        target: 10,
        range: { start: time(0) },
      },
    ]);
    expect(report.stats.count).toBe(0);
    expect(report.stats.winRate).toBeNull();
  });
});

describe("scanTrade", () => {
  it("stays pending until price trades, and resolveOutcome still says unfilled", () => {
    const bars = [bar(0, 11, 9), bar(1, 11, 9.5)];
    const prices = {
      direction: "up" as const,
      entry: 12,
      stop: 8,
      target: 14,
      entryTime: time(0),
    };
    expect(scanTrade(bars, prices).status).toBe("pending");
    expect(resolveOutcome(bars, prices)).toBe("unfilled");
  });

  it("is unfilled when the stop is hit before the entry", () => {
    const bars = [bar(0, 11, 9), bar(1, 9, 7)];
    const prices = {
      direction: "up" as const,
      entry: 12,
      stop: 8,
      target: 14,
      entryTime: time(0),
    };
    expect(scanTrade(bars, prices).status).toBe("unfilled");
    expect(resolveOutcome(bars, prices)).toBe("unfilled");
  });

  it("keeps the planned outcome when no manager is attached", () => {
    const bars = [bar(0, 10, 9), bar(1, 10.5, 9.5, 10.2), bar(2, 15, 10)];
    const scan = scanTrade(bars, {
      direction: "up",
      entry: 10,
      stop: 8,
      target: 14,
      entryTime: time(0),
    });
    expect(scan.status).toBe("win");
    expect(scan.revisions).toEqual([]);
    expect(scan.sizeMarks).toEqual([]);
    expect(scan.remainingSize).toBe(0);
  });

  it("judges each open bar and stops out on the tightened stop", () => {
    const judged: number[] = [];
    const bars = [bar(0, 10, 9), bar(1, 11, 10, 10.5), bar(2, 11, 9.4, 10), bar(3, 16, 12)];
    const scan = scanTrade(bars, {
      direction: "up",
      entry: 10,
      stop: 8,
      target: 14,
      entryTime: time(0),
      manager: (state) => {
        judged.push(state.bar.time);
        if (state.bar.time !== bars[1]!.time) return [];
        return [{ kind: "adjust", stop: 9.5, target: 14 }];
      },
    });
    expect(judged).toEqual([bars[0]!.time, bars[1]!.time]);
    expect(scan.status).toBe("loss");
    expect(scan.exitTime).toBe(time(2));
    expect(scan.activeStop).toBe(9.5);
    expect(scan.revisions).toEqual([{ time: time(2), stop: 9.5, target: 14 }]);
    expect(scan.remainingSize).toBe(0);
  });

  it("counts a profitable scale-out as a win when the remainder stops", () => {
    const bars = [bar(0, 10, 9), bar(1, 14.5, 10, 14), bar(2, 9, 7.5)];
    const scan = scanTrade(bars, {
      direction: "up",
      entry: 10,
      stop: 8,
      target: 20,
      entryTime: time(0),
      manager: (state) => {
        if (state.bar.time !== bars[1]!.time) return [];
        return [{ kind: "exit", fraction: 0.5, price: state.bar.close }];
      },
    });
    expect(scan.status).toBe("win");
    expect(scan.exitTime).toBe(time(2));
    expect(scan.remainingSize).toBe(0);
  });

  it("counts a flat or losing scale-out as a loss when the remainder stops", () => {
    const flat = [bar(0, 10, 9), bar(1, 12.5, 10, 12), bar(2, 9, 7.5)];
    const losing = [bar(0, 10, 9), bar(1, 11, 10, 10.5), bar(2, 9, 7.5)];
    const prices = {
      direction: "up" as const,
      entry: 10,
      stop: 8,
      target: 20,
      entryTime: time(0),
    };
    const manager = (closeBar: Bar) => (state: { bar: Bar }) => {
      if (state.bar.time !== closeBar.time) return [];
      return [{ kind: "exit" as const, fraction: 0.5, price: state.bar.close }];
    };
    expect(scanTrade(flat, { ...prices, manager: manager(flat[1]!) }).status).toBe("loss");
    expect(scanTrade(losing, { ...prices, manager: manager(losing[1]!) }).status).toBe("loss");
  });

  it("takes a partial at the close and lets the remainder reach the target", () => {
    const judged: number[] = [];
    const bars = [bar(0, 10, 9), bar(1, 11.5, 10, 11), bar(2, 15, 11)];
    const scan = scanTrade(bars, {
      direction: "up",
      entry: 10,
      stop: 8,
      target: 14,
      entryTime: time(0),
      manager: (state) => {
        judged.push(state.bar.time);
        if (state.bar.time !== bars[1]!.time) return [];
        return [{ kind: "exit", fraction: 0.5, price: state.bar.close }];
      },
    });
    expect(judged).toEqual([bars[0]!.time, bars[1]!.time]);
    expect(scan.status).toBe("win");
    expect(scan.sizeMarks).toEqual([
      {
        time: time(1),
        kind: "exit",
        price: 11,
        size: 0.5,
        remaining: 0.5,
        averageEntry: 10,
      },
      {
        time: time(2),
        kind: "exit",
        price: 14,
        size: 0.5,
        remaining: 0,
        averageEntry: 10,
      },
    ]);
  });

  it("flattens at the close and does not judge later bars", () => {
    const judged: number[] = [];
    const bars = [bar(0, 10, 9), bar(1, 11.5, 10, 11), bar(2, 15, 11)];
    const scan = scanTrade(bars, {
      direction: "up",
      entry: 10,
      stop: 8,
      target: 14,
      entryTime: time(0),
      manager: (state) => {
        judged.push(state.bar.time);
        return [{ kind: "exit", fraction: 1, price: state.bar.close }];
      },
    });
    expect(judged).toEqual([bars[0]!.time]);
    expect(scan.status).toBe("loss");
    expect(scan.remainingSize).toBe(0);
    expect(scan.exitTime).toBe(time(0));
  });

  it("fills a resting add on the next bar that trades its price", () => {
    const bars = [bar(0, 10, 9), bar(1, 11, 10, 10.5), bar(2, 12.5, 11.5, 12)];
    const scan = scanTrade(bars, {
      direction: "up",
      entry: 10,
      stop: 8,
      target: 20,
      entryTime: time(0),
      manager: (state) => {
        if (state.bar.time !== bars[1]!.time) return [];
        return [{ kind: "add", size: 1, price: 12 }];
      },
    });
    expect(scan.status).toBe("open");
    expect(scan.remainingSize).toBe(2);
    expect(scan.sizeMarks).toEqual([
      {
        time: time(2),
        kind: "add",
        price: 12,
        size: 1,
        remaining: 2,
        averageEntry: 11,
      },
    ]);
  });
});

describe("scoreTradeStats", () => {
  it("uses winner reward/risk and counts a loss as -1R", () => {
    const stats = scoreTradeStats([
      trade({ basis: "a", outcome: "win", rewardRisk: 2 }),
      trade({ basis: "a", outcome: "loss", rewardRisk: 3 }),
      trade({ basis: "a", outcome: "open" }),
      trade({ basis: "a", outcome: "unfilled", rewardRisk: null }),
    ]);
    expect(stats.winRate).toBe(0.5);
    expect(stats.avgPayoffRatio).toBe(2);
    expect(stats.expectancy).toBe(0.5);
    expect(stats.open).toBe(1);
    expect(stats.unfilled).toBe(1);
  });

  it("is -1 when every decided trade loses", () => {
    const stats = scoreTradeStats([
      trade({ basis: "a", outcome: "loss", rewardRisk: 2 }),
      trade({ basis: "a", outcome: "loss", rewardRisk: 4 }),
    ]);
    expect(stats.winRate).toBe(0);
    expect(stats.avgPayoffRatio).toBeNull();
    expect(stats.expectancy).toBe(-1);
  });

  it("uses cash PnL over initial risk when the trade has exit marks", () => {
    const mark = (
      index: number,
      price: number,
      size: number,
      remaining: number,
    ): SetupTrade["sizeMarks"][number] => ({
      time: time(index),
      kind: "exit",
      price,
      size,
      remaining,
      averageEntry: 10,
    });
    const stats = scoreTradeStats([
      trade({
        basis: "a",
        outcome: "win",
        rewardRisk: 2,
        sizeMarks: [mark(1, 12, 0.5, 0.5), mark(2, 10, 0.5, 0)],
      }),
      trade({
        basis: "a",
        outcome: "loss",
        rewardRisk: 2,
        sizeMarks: [mark(2, 9, 1, 0)],
      }),
    ]);
    expect(stats.winRate).toBe(0.5);
    expect(stats.avgPayoffRatio).toBe(1);
    expect(stats.expectancy).toBe(0);
  });

  it("copies the candidate identity onto a position", () => {
    expect(
      tradePositionFromCandidate({
        basis: "high2",
        direction: "up",
        signalTime: time(1),
        signalPrice: 11,
        entry: 12,
        stop: 9,
        target: 15,
        entryTime: time(2),
        range: { start: time(0), end: time(3) },
      }),
    ).toEqual({
      basis: "high2",
      signalTime: time(1),
      signalPrice: 11,
      range: { start: time(0), end: time(3) },
    });
  });

  it("leaves the three rates null when nothing is decided", () => {
    const stats = scoreTradeStats([trade({ basis: "a", outcome: "open" })]);
    expect(stats.winRate).toBeNull();
    expect(stats.avgPayoffRatio).toBeNull();
    expect(stats.expectancy).toBeNull();
  });
});

function candidate(overrides: Partial<SetupCandidate> = {}): SetupCandidate {
  return {
    basis: "high1",
    direction: "up",
    signalTime: time(0),
    signalPrice: 10,
    entry: 10,
    stop: 8,
    target: 14,
    entryTime: time(0),
    range: { start: time(0) },
    ...overrides,
  };
}

describe("trade exit", () => {
  it("records the stop when a planned trade loses", () => {
    const bars = [bar(0, 10, 9), bar(1, 10.5, 9.5), bar(2, 10, 7)];
    const report = measureReport("test", bars, [candidate()]);
    expect(report.trades[0]?.outcome).toBe("loss");
    expect(report.trades[0]?.exit).toEqual({ time: time(2), price: 8 });
  });

  it("records the target when a planned trade wins", () => {
    const bars = [bar(0, 10, 9), bar(1, 10.5, 9.5), bar(2, 15, 10)];
    const report = measureReport("test", bars, [candidate()]);
    expect(report.trades[0]?.exit).toEqual({ time: time(2), price: 14 });
  });

  it("omits exit while the trade is still open", () => {
    const bars = [bar(0, 10, 9), bar(1, 11, 9.5), bar(2, 12.5, 10)];
    const report = measureReport("test", bars, [candidate()]);
    expect(report.trades[0]?.outcome).toBe("open");
    expect(report.trades[0]?.exit).toBeUndefined();
  });

  it("uses the size mark that flattens a managed trade", () => {
    const bars = [bar(0, 10, 9), bar(1, 11.5, 10, 11), bar(2, 15, 11)];
    const report = measureReport("test", bars, [
      candidate({
        manager: (state) => {
          if (state.bar.time !== bars[1]!.time) return [];
          return [{ kind: "exit", fraction: 0.5, price: state.bar.close }];
        },
      }),
    ]);
    expect(report.trades[0]?.outcome).toBe("win");
    expect(report.trades[0]?.exit).toEqual({ time: time(2), price: 14 });
  });

  it("uses planned cash when a closed trade has no exit marks", () => {
    expect(tradeCashPnl(trade({ basis: "a", outcome: "win", reward: 4, rewardRisk: 2 }))).toBe(4);
    expect(tradeCashPnl(trade({ basis: "b", outcome: "loss", risk: 2 }))).toBe(-2);
    expect(tradeCashPnl(trade({ basis: "c", outcome: "open" }))).toBeNull();
  });

  it("sums exit fills for a managed trade", () => {
    expect(
      tradeCashPnl(
        trade({
          basis: "a",
          outcome: "win",
          entry: 10,
          risk: 2,
          sizeMarks: [
            {
              time: time(1),
              kind: "exit",
              price: 11,
              size: 0.5,
              remaining: 0.5,
              averageEntry: 10,
            },
            {
              time: time(2),
              kind: "exit",
              price: 14,
              size: 0.5,
              remaining: 0,
              averageEntry: 10,
            },
          ],
        }),
      ),
    ).toBe(2.5);
  });

  it("leaves open and unfilled scans without an exit price", () => {
    expect(
      tradeExitFromResult({
        outcome: "open",
        maxFavorable: 1,
        exitTime: time(2),
        revisions: [],
        sizeMarks: [],
        workingOrders: [],
        activeStop: 8,
        activeTarget: 14,
        remainingSize: 1,
      }),
    ).toBeUndefined();
    expect(
      tradeExitFromResult({
        outcome: "unfilled",
        maxFavorable: 0,
        revisions: [],
        sizeMarks: [],
        workingOrders: [],
        activeStop: 8,
        activeTarget: 14,
        remainingSize: 0,
      }),
    ).toBeUndefined();
  });
});
