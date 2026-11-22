import { describe, expect, it } from "vitest";
import { parseScoreRanges, serializeScoreRanges } from "../../src/page/scoreRanges.js";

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
