import { describe, expect, it } from "vitest";
import type { Bar } from "../../src/types/bars.js";
import type { SetupCandidate } from "../../src/utils/setupMeasure.js";
import { toTimeString } from "../../src/utils/time.js";
import {
  detectScoreSetups,
  intervalRelation,
  scoreEntrySetups,
} from "../../src/strategy/scoreEntrySetups.js";

const T0 = 1_700_000_000;

function bar(index: number, high: number, low: number): Bar {
  const close = (high + low) / 2;
  return { time: T0 + index * 60, open: close, high, low, close };
}

function time(index: number): string {
  return toTimeString(T0 + index * 60);
}

function candidate(partial: Partial<SetupCandidate> & Pick<SetupCandidate, "entryTime">): SetupCandidate {
  return {
    basis: "high2",
    direction: "up",
    signalTime: partial.entryTime,
    signalPrice: 10,
    entry: 10,
    stop: 8,
    target: 14,
    range: { start: partial.entryTime, end: partial.entryTime },
    ...partial,
  };
}

function series(): Bar[] {
  return [
    bar(0, 11, 9),
    bar(1, 10, 9),
    bar(2, 14, 9),
    bar(3, 11, 9),
    bar(4, 10, 9),
    bar(5, 9, 7),
  ];
}

describe("intervalRelation", () => {
  it("treats a shared endpoint as partial and an equal span as nested", () => {
    expect(intervalRelation({ start: 0, end: 10 }, { start: 10, end: 20 })).toBe("partial");
    expect(intervalRelation({ start: 2, end: 4 }, { start: 0, end: 10 })).toBe("nested");
    expect(intervalRelation({ start: 0, end: 10 }, { start: 2, end: 4 })).toBe("outer");
    expect(intervalRelation({ start: 0, end: 5 }, { start: 0, end: 5 })).toBe("nested");
    expect(intervalRelation({ start: 0, end: 4 }, { start: 5, end: 9 })).toBe("disjoint");
  });
});

describe("scoreEntrySetups", () => {
  it("takes an entry only on the bar that prints it, then settles the later bars", () => {
    const report = scoreEntrySetups(series(), {
      from: time(0),
      to: time(2),
      functionId: "measureSecondEntry",
      detect: (prefix) => {
        const last = prefix[prefix.length - 1]!;
        if (toTimeString(last.time) !== time(0)) return [];
        return [candidate({ entryTime: time(0) })];
      },
    });
    expect(report.trades).toHaveLength(1);
    expect(report.trades[0]?.outcome).toBe("win");
    expect(report.stats.winRate).toBe(1);
    expect(report.stats.avgPayoffRatio).toBe(2);
    expect(report.stats.expectancy).toBe(2);
  });

  it("drops a signal that appears only after later bars", () => {
    const report = scoreEntrySetups(series(), {
      from: time(0),
      functionId: "measureSecondEntry",
      detect: (prefix) => {
        const last = prefix[prefix.length - 1]!;
        if (toTimeString(last.time) !== time(1)) return [];
        return [candidate({ entryTime: time(0) })];
      },
    });
    expect(report.trades).toEqual([]);
    expect(report.stats.winRate).toBeNull();
  });

  it("keeps an unfilled stop order out of the rates", () => {
    const bars = [bar(0, 11, 9), bar(1, 9, 7)];
    const report = scoreEntrySetups(bars, {
      from: time(0),
      functionId: "measureSecondEntry",
      detect: (prefix) =>
        prefix.length === 1 ? [candidate({ entryTime: time(0) })] : [],
    });
    expect(report.trades[0]?.outcome).toBe("unfilled");
    expect(report.stats.winRate).toBeNull();
    expect(report.stats.expectancy).toBeNull();
    expect(report.stats.unfilled).toBe(1);
  });

  it("does not let bars after to turn an open trade into a win", () => {
    const open = scoreEntrySetups(series(), {
      from: time(0),
      to: time(1),
      functionId: "measureSecondEntry",
      detect: (prefix) =>
        prefix.length === 1 ? [candidate({ entryTime: time(0) })] : [],
    });
    const win = scoreEntrySetups(series(), {
      from: time(0),
      to: time(2),
      functionId: "measureSecondEntry",
      detect: (prefix) =>
        prefix.length === 1 ? [candidate({ entryTime: time(0) })] : [],
    });
    expect(open.trades[0]?.outcome).toBe("open");
    expect(open.stats.winRate).toBeNull();
    expect(win.trades[0]?.outcome).toBe("win");
  });

  it("blocks a nested span unless nested overlap is allowed", () => {
    const detect = (prefix: readonly Bar[]) => {
      if (prefix.length !== 1) return [];
      return [
        candidate({
          entryTime: time(0),
          entry: 10,
          range: { start: time(0), end: time(4) },
        }),
        candidate({
          entryTime: time(0),
          entry: 11,
          stop: 9,
          target: 15,
          range: { start: time(1), end: time(2) },
        }),
      ];
    };
    const blocked = scoreEntrySetups([bar(0, 11, 9), bar(1, 11, 9)], {
      from: time(0),
      functionId: "measureSecondEntry",
      detect,
    });
    const allowed = scoreEntrySetups([bar(0, 11, 9), bar(1, 11, 9)], {
      from: time(0),
      functionId: "measureSecondEntry",
      overlap: { nested: true },
      detect,
    });
    expect(blocked.trades).toHaveLength(1);
    expect(blocked.skipped).toBe(1);
    expect(allowed.trades).toHaveLength(2);
  });

  it("allows a disjoint span while overlap is off", () => {
    const report = scoreEntrySetups(series(), {
      from: time(0),
      functionId: "measureSecondEntry",
      detect: (prefix) => {
        const last = toTimeString(prefix[prefix.length - 1]!.time);
        if (last === time(0)) {
          return [candidate({
            entryTime: time(0),
            range: { start: time(0), end: time(0) },
          })];
        }
        if (last === time(3)) {
          return [candidate({
            entryTime: time(3),
            entry: 11,
            stop: 9,
            target: 16,
            range: { start: time(3), end: time(3) },
          })];
        }
        return [];
      },
    });
    expect(report.skipped).toBe(0);
    expect(report.trades).toHaveLength(2);
  });

  it("expects -1 when both decided trades lose", () => {
    const bars = [
      bar(0, 11, 9),
      bar(1, 10, 9),
      bar(2, 9, 7),
      bar(3, 11, 9),
      bar(4, 10, 9),
      bar(5, 9, 7),
    ];
    const report = scoreEntrySetups(bars, {
      from: time(0),
      functionId: "measureSecondEntry",
      detect: (prefix) => {
        const last = toTimeString(prefix[prefix.length - 1]!.time);
        if (last === time(0)) {
          return [candidate({
            entryTime: time(0),
            target: 20,
            range: { start: time(0), end: time(0) },
          })];
        }
        if (last === time(3)) {
          return [candidate({
            entryTime: time(3),
            target: 20,
            range: { start: time(3), end: time(3) },
          })];
        }
        return [];
      },
    });
    expect(report.trades.map((trade) => trade.outcome)).toEqual(["loss", "loss"]);
    expect(report.stats.winRate).toBe(0);
    expect(report.stats.avgPayoffRatio).toBeNull();
    expect(report.stats.expectancy).toBe(-1);
  });

  it("records an out-of-order target as invalid", () => {
    const report = scoreEntrySetups([bar(0, 11, 9)], {
      from: time(0),
      functionId: "measureSecondEntry",
      detect: () => [candidate({ entryTime: time(0), target: 9 })],
    });
    expect(report.trades).toEqual([]);
    expect(report.invalid).toHaveLength(1);
  });

  it("rejects a take-profit name on a single-target function", () => {
    expect(() =>
      detectScoreSetups("measureWedge", [bar(0, 11, 9)], "TP1"),
    ).toThrow(/single target/);
  });

  it("returns an empty report when the window is after the last bar", () => {
    const report = scoreEntrySetups([bar(0, 11, 9)], {
      from: time(3),
      to: time(4),
      functionId: "measureWedge",
      detect: () => {
        throw new Error("detect should not run");
      },
    });
    expect(report.trades).toEqual([]);
    expect(report.stats.expectancy).toBeNull();
  });
});
