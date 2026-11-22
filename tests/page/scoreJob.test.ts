import { describe, expect, it, vi } from "vitest";
import type { Bar } from "../../src/types/bars.js";
import { timeframeSeconds } from "../../src/types/bars.js";
import {
  SCORE_WARMUP_BARS,
  iterateScoreRows,
  parseScoreRequest,
  scoreJobTotal,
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
  it("counts one row for every symbol, timeframe, range, and function", () => {
    expect(scoreJobTotal(request())).toBe(2);
  });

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

  it("keeps an omitted entry count and accepts a Second entry count", () => {
    expect(
      parseScoreRequest({
        ...request(),
        functions: [{ id: "measureSecondEntry" }],
      }).functions[0],
    ).toEqual({ id: "measureSecondEntry" });
    expect(
      parseScoreRequest({
        ...request(),
        functions: [{ id: "measureSecondEntry", entryCount: 1 }],
      }).functions[0],
    ).toEqual({ id: "measureSecondEntry", entryCount: 1 });
  });

  it("rejects a bad or misplaced entry count", () => {
    expect(() =>
      parseScoreRequest({
        ...request(),
        functions: [{ id: "measureSecondEntry", entryCount: 0 }],
      }),
    ).toThrow(/entryCount/);
    expect(() =>
      parseScoreRequest({
        ...request(),
        functions: [{ id: "measureSecondEntry", entryCount: 1.5 }],
      }),
    ).toThrow(/entryCount/);
    expect(() =>
      parseScoreRequest({
        ...request(),
        functions: [{ id: "measureWedge", entryCount: 1 }],
      }),
    ).toThrow(/does not take entryCount/);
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

  it("stops after the first thrown load and still continues past an empty load", async () => {
    const load = vi.fn(async (params: { symbol: string }) => {
      if (params.symbol === "EURUSD") return [] as Bar[];
      throw new Error("mt5 down");
    });
    const rows = [];
    await expect(async () => {
      for await (const row of iterateScoreRows(request(), { load })) {
        rows.push(row);
      }
    }).rejects.toThrow(/mt5 down/);
    expect(rows.map((row) => row.error)).toEqual(["no bars", "mt5 down"]);
    expect(rows[1]?.winRate).toBeNull();
    expect(rows[1]?.count).toBe(0);
    expect(load).toHaveBeenCalledTimes(2);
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

  it("forwards a Second entry count and omits the field when absent", async () => {
    const score = vi.fn(() => report());
    const rows = [];
    for await (const row of iterateScoreRows(
      {
        ...request(),
        symbols: ["EURUSD"],
        functions: [
          { id: "measureSecondEntry", entryCount: 1 },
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
      expect.objectContaining({ functionId: "measureSecondEntry", entryCount: 1 }),
    );
    const forwarded = score.mock.calls as ReadonlyArray<
      readonly [unknown, { entryCount?: number }]
    >;
    expect(forwarded[1]?.[1]).not.toHaveProperty("entryCount");
  });
});
