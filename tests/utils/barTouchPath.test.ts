import { describe, expect, it } from "vitest";
import type { Bar } from "../../src/types/bars.js";
import { noteBarTouch, pruneBarTouchPaths } from "../../src/utils/barTouchPath.js";

const bar = (time: number, high: number, low: number): Bar => ({
  time,
  open: low,
  high,
  low,
  close: high,
});

describe("noteBarTouch", () => {
  it("keeps a sample only when the extremes move", () => {
    const paths = new Map();
    const forming = bar(1_700_000_000, 10, 9);
    noteBarTouch(paths, forming, 1);
    noteBarTouch(paths, forming, 2);
    noteBarTouch(paths, { ...forming, high: 11 }, 3);
    expect(paths.get("2023-11-14T22:13:20Z")).toEqual([
      { at: 1, high: 10, low: 9 },
      { at: 3, high: 11, low: 9 },
    ]);
  });

  it("drops paths for bars the session no longer holds", () => {
    const paths = new Map();
    const kept = bar(1_700_000_000, 10, 9);
    const gone = bar(1_700_000_060, 11, 10);
    noteBarTouch(paths, kept, 1);
    noteBarTouch(paths, gone, 2);
    pruneBarTouchPaths(paths, [kept]);
    expect([...paths.keys()]).toEqual(["2023-11-14T22:13:20Z"]);
  });
});
