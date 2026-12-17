import { describe, expect, it } from "vitest";
import type { Bar } from "../../src/types/bars.js";
import type { SetupCandidate } from "../../src/utils/setupMeasure.js";
import { toTimeString } from "../../src/utils/time.js";
import {
  detectScoreSetups,
  intervalRelation,
  scoreEntrySetups,
  type ScoreSetProgress,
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
  it("takes an entry inside the window and settles the later bars", () => {
    const report = scoreEntrySetups(series(), {
      from: time(0),
      to: time(2),
      functionId: "measureSecondEntry",
      detect: () => [candidate({ entryTime: time(0) })],
    });
    expect(report.trades).toHaveLength(1);
    expect(report.trades[0]?.outcome).toBe("win");
    expect(report.stats.winRate).toBe(1);
    expect(report.stats.avgPayoffRatio).toBeNull();
    expect(report.stats.expectancy).toBe(2);
  });

  it("keeps an entry that is named only after later bars", () => {
    const report = scoreEntrySetups(series(), {
      from: time(0),
      functionId: "measureSecondEntry",
      detect: () => [candidate({ entryTime: time(0) })],
    });
    expect(report.trades).toHaveLength(1);
    expect(report.trades[0]?.outcome).toBe("win");
  });

  it("ignores an entry before from", () => {
    const report = scoreEntrySetups(series(), {
      from: time(3),
      functionId: "measureSecondEntry",
      detect: () => [candidate({ entryTime: time(0) })],
    });
    expect(report.trades).toEqual([]);
  });

  it("keeps an unfilled stop order out of the rates", () => {
    const bars = [bar(0, 9.5, 9), bar(1, 9, 7)];
    const report = scoreEntrySetups(bars, {
      from: time(0),
      functionId: "measureSecondEntry",
      detect: () => [candidate({ entryTime: time(0) })],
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
      detect: () => [candidate({ entryTime: time(0) })],
    });
    const win = scoreEntrySetups(series(), {
      from: time(0),
      to: time(2),
      functionId: "measureSecondEntry",
      detect: () => [candidate({ entryTime: time(0) })],
    });
    expect(open.trades[0]?.outcome).toBe("open");
    expect(open.stats.winRate).toBeNull();
    expect(win.trades[0]?.outcome).toBe("win");
  });

  it("blocks a nested span unless nested overlap is allowed", () => {
    const detect = () => [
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
      detect: () => [
        candidate({
          entryTime: time(0),
          range: { start: time(0), end: time(0) },
        }),
        candidate({
          entryTime: time(3),
          entry: 11,
          stop: 9,
          target: 16,
          range: { start: time(3), end: time(3) },
        }),
      ],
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
      detect: () => [
        candidate({
          entryTime: time(0),
          target: 20,
          range: { start: time(0), end: time(0) },
        }),
        candidate({
          entryTime: time(3),
          target: 20,
          range: { start: time(3), end: time(3) },
        }),
      ],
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

  it("reports detect, then each candidate, then each settled trade", () => {
    const events: ScoreSetProgress[] = [];
    let sawDetect = false;
    const report = scoreEntrySetups(series(), {
      from: time(0),
      functionId: "measureSecondEntry",
      detect: () => {
        expect(events).toEqual([{ phase: "detect" }]);
        sawDetect = true;
        return [
          candidate({
            entryTime: time(0),
            range: { start: time(0), end: time(0) },
          }),
          candidate({
            entryTime: time(3),
            entry: 11,
            stop: 9,
            target: 16,
            range: { start: time(3), end: time(3) },
          }),
        ];
      },
      onProgress: (event) => {
        if (event.phase !== "detect") expect(sawDetect).toBe(true);
        events.push(event);
      },
    });
    expect(report.trades).toHaveLength(2);
    expect(events).toEqual([
      { phase: "detect" },
      { phase: "filter", index: 1, total: 2 },
      { phase: "filter", index: 2, total: 2 },
      { phase: "settle", index: 1, total: 2 },
      { phase: "settle", index: 2, total: 2 },
    ]);
  });

  it("reports detect only when every entry is outside the window", () => {
    const events: ScoreSetProgress[] = [];
    const report = scoreEntrySetups(series(), {
      from: time(3),
      functionId: "measureSecondEntry",
      detect: () => [candidate({ entryTime: time(0) })],
      onProgress: (event) => events.push(event),
    });
    expect(report.trades).toEqual([]);
    expect(events).toEqual([{ phase: "detect" }]);
  });

  it("reports a filter step and no settle when the only candidate is invalid", () => {
    const events: ScoreSetProgress[] = [];
    const report = scoreEntrySetups([bar(0, 11, 9)], {
      from: time(0),
      functionId: "measureSecondEntry",
      detect: () => [candidate({ entryTime: time(0), target: 9 })],
      onProgress: (event) => events.push(event),
    });
    expect(report.invalid).toHaveLength(1);
    expect(events).toEqual([
      { phase: "detect" },
      { phase: "filter", index: 1, total: 1 },
    ]);
  });

  it("returns an empty report when the window is after the last bar", () => {
    const events: ScoreSetProgress[] = [];
    const report = scoreEntrySetups([bar(0, 11, 9)], {
      from: time(3),
      to: time(4),
      functionId: "measureWedge",
      detect: () => {
        throw new Error("detect should not run");
      },
      onProgress: (event) => events.push(event),
    });
    expect(report.trades).toEqual([]);
    expect(report.stats.expectancy).toBeNull();
    expect(events).toEqual([]);
  });
});
