import { describe, expect, it } from "vitest";
import {
  joinScoreTime,
  nearestScoreMinute,
  parseScoreRanges,
  serializeScoreRanges,
  splitScoreTime,
} from "../../src/page/scoreRanges.js";

describe("splitScoreTime", () => {
  it("keeps only 00, 15, 30, and 45", () => {
    expect(nearestScoreMinute(52)).toBe("45");
    expect(nearestScoreMinute(7)).toBe("00");
    expect(nearestScoreMinute(8)).toBe("15");
    expect(nearestScoreMinute(23)).toBe("30");
    expect(splitScoreTime("2026-11-09T15:52")).toEqual({
      date: "2026-11-09",
      hour: "15",
      minute: "45",
    });
    expect(joinScoreTime({ date: "2026-11-09", hour: "15", minute: "45" })).toBe(
      "2026-11-09T15:45",
    );
    expect(joinScoreTime({ date: "", hour: "15", minute: "30" })).toBe("");
    expect(joinScoreTime({ date: "2026-11-09", hour: "15", minute: "07" })).toBe(
      "2026-11-09T15:00",
    );
  });
});

describe("parseScoreRanges", () => {
  it("restores the last start and end", () => {
    const raw = serializeScoreRanges([
      { from: "2026-11-09T15:52", to: "2026-11-16T15:53" },
      { from: "2026-11-01T00:00", to: "" },
    ]);
    expect(parseScoreRanges(raw)).toEqual([
      { from: "2026-11-09T15:52", to: "2026-11-16T15:53" },
      { from: "2026-11-01T00:00", to: "" },
    ]);
  });

  it("drops blank, broken, and non-array values", () => {
    expect(parseScoreRanges(null)).toEqual([]);
    expect(parseScoreRanges("not json")).toEqual([]);
    expect(parseScoreRanges('{"from":"2026-11-09T15:52"}')).toEqual([]);
    expect(
      parseScoreRanges(
        JSON.stringify([{ from: "", to: "2026-11-16T15:53" }, { from: "2026-11-09T15:52" }]),
      ),
    ).toEqual([{ from: "2026-11-09T15:52", to: "" }]);
  });
});
