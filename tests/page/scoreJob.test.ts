import { describe, expect, it, vi } from "vitest";
import type { Bar } from "../../src/types/bars.js";
import { timeframeSeconds } from "../../src/types/bars.js";
import {
  SCORE_WARMUP_BARS,
  iterateScoreRows,
  parseScoreRequest,
} from "../../src/page/scoreJob.js";
import type { ScoreReport } from "../../src/strategy/scoreEntrySetups.js";

const FROM = 1_700_000_000;

function request() {
  return {
    symbols: ["EURUSD", "XAUUSD"],
    timeframes: ["M5" as const],
    ranges: [{ from: FROM, to: FROM + 3600 }],
    functions: [{ id: "measureWedge" as const }],
    overlap: { partial: false, nested: false, outer: false },
  };
}

function report(): ScoreReport {
  return {
    functionId: "measureWedge",
    trades: [],
    invalid: [],
    skipped: 0,
    stats: {
      count: 1,
      filled: 1,
      wins: 1,
      losses: 0,
      open: 0,
      unfilled: 0,
      winRate: 1,
      avgPayoffRatio: 2,
      expectancy: 2,
    },
  };
}

describe("parseScoreRequest", () => {
  it("rejects an unknown function and a reversed range", () => {
    expect(() => parseScoreRequest({ ...request(), functions: [{ id: "nope" }] })).toThrow(
      /unknown function/,
    );
    expect(() =>
      parseScoreRequest({
        ...request(),
        ranges: [{ from: FROM, to: FROM - 1 }],
      }),
    ).toThrow(/before from/);
  });

  it("rejects a take-profit on a single-target function", () => {
    expect(() =>
      parseScoreRequest({
        ...request(),
        functions: [{ id: "measureWedge", target: "TP1" }],
      }),
    ).toThrow(/no TP1/);
  });

  it("keeps an omitted judge list and accepts an empty Second entry list", () => {
    expect(
      parseScoreRequest({
        ...request(),
        functions: [{ id: "measureSecondEntry", target: "TP2" }],
      }).functions[0],
    ).toEqual({ id: "measureSecondEntry", target: "TP2" });
    expect(
      parseScoreRequest({
        ...request(),
        functions: [{ id: "measureSecondEntry", judges: [] }],
      }).functions[0],
    ).toEqual({ id: "measureSecondEntry", judges: [] });
    expect(
      parseScoreRequest({
        ...request(),
        functions: [{ id: "measureSecondEntry", judges: ["judgeDoji", "judgeClimax"] }],
      }).functions[0],
    ).toEqual({
      id: "measureSecondEntry",
      judges: ["judgeDoji", "judgeClimax"],
    });
  });

  it("rejects an unknown, duplicate, or misplaced judge list", () => {
    expect(() =>
      parseScoreRequest({
        ...request(),
        functions: [{ id: "measureSecondEntry", judges: ["judgeOutsideBar"] }],
      }),
    ).toThrow(/unknown judge/);
    expect(() =>
      parseScoreRequest({
        ...request(),
        functions: [{ id: "measureSecondEntry", judges: ["judgeDoji", "judgeDoji"] }],
      }),
    ).toThrow(/duplicate judge/);
    expect(() =>
      parseScoreRequest({
        ...request(),
        functions: [{ id: "measureWedge", judges: [] }],
      }),
    ).toThrow(/does not take judges/);
  });
});

describe("iterateScoreRows", () => {
  it("loads a warmup and returns one row per combination", async () => {
    const load = vi.fn(async () => [{ time: FROM, open: 1, high: 1, low: 1, close: 1 }] as Bar[]);
    const score = vi.fn(() => report());
    const rows = [];
    for await (const row of iterateScoreRows(request(), { load, score })) {
      rows.push(row);
    }
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      symbol: "EURUSD",
      functionId: "measureWedge",
      winRate: 1,
      expectancy: 2,
    });
    expect(load).toHaveBeenCalledWith({
      symbol: "EURUSD",
      timeframe: "M5",
      from: FROM - SCORE_WARMUP_BARS * timeframeSeconds("M5"),
      to: FROM + 3600,
    });
    expect(score).toHaveBeenCalledTimes(2);
  });

  it("keeps a load failure on that row", async () => {
    const rows = [];
    for await (const row of iterateScoreRows(request(), {
      load: async () => {
        throw new Error("mt5 down");
      },
    })) {
      rows.push(row);
    }
    expect(rows[0]?.error).toBe("mt5 down");
    expect(rows[0]?.winRate).toBeNull();
    expect(rows[1]?.error).toBe("mt5 down");
  });

  it("reports an empty load without calling the scorer", async () => {
    const score = vi.fn(() => report());
    const rows = [];
    for await (const row of iterateScoreRows(
      { ...request(), symbols: ["EURUSD"] },
      { load: async () => [], score },
    )) {
      rows.push(row);
    }
    expect(rows[0]?.error).toBe("no bars");
    expect(score).not.toHaveBeenCalled();
  });

  it("forwards a Second entry judge subset and omits the field when absent", async () => {
    const score = vi.fn(() => report());
    const rows = [];
    for await (const row of iterateScoreRows(
      {
        ...request(),
        symbols: ["EURUSD"],
        functions: [
          { id: "measureSecondEntry", judges: ["judgeDoji"] },
          { id: "measureWedge" },
        ],
      },
      {
        load: async () => [{ time: FROM, open: 1, high: 1, low: 1, close: 1 }] as Bar[],
        score,
      },
    )) {
      rows.push(row);
    }
    expect(rows).toHaveLength(2);
    expect(score).toHaveBeenNthCalledWith(
      1,
      expect.any(Array),
      expect.objectContaining({
        functionId: "measureSecondEntry",
        judges: ["judgeDoji"],
      }),
    );
    const forwarded = score.mock.calls as ReadonlyArray<
      readonly [unknown, { judges?: readonly string[] }]
    >;
    expect(forwarded[1]?.[1]).not.toHaveProperty("judges");
  });
});
