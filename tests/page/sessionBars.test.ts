import { describe, expect, it } from "vitest";
import {
  closedScanChanged,
  closedScanKey,
  earliestMarkUnix,
  mergeSessionBars,
} from "../../src/page/sessionBars.js";
import type { Bar } from "../../src/types/bars.js";

function bar(time: number, close = 1): Bar {
  return { time, open: close, high: close, low: close, close };
}

describe("mergeSessionBars", () => {
  it("keeps bars older than the latest fetch and updates the overlap", () => {
    const previous = [bar(1, 10), bar(2, 20), bar(3, 30)];
    const incoming = [bar(3, 31), bar(4, 40)];
    expect(mergeSessionBars(previous, incoming)).toEqual([
      bar(1, 10),
      bar(2, 20),
      bar(3, 31),
      bar(4, 40),
    ]);
    expect(previous[2]?.close).toBe(30);
  });

  it("returns a copy of the first fetch", () => {
    const incoming = [bar(1)];
    const merged = mergeSessionBars([], incoming);
    incoming[0]!.close = 9;
    expect(merged[0]?.close).toBe(1);
  });
});

describe("closedScanChanged", () => {
  it("skips a rescan when the last closed bar and options stay put", () => {
    const closed = [bar(1), bar(2)];
    const key = closedScanKey(closed, "measures");
    expect(closedScanChanged(undefined, key)).toBe(true);
    expect(closedScanChanged(key, closedScanKey(closed, "measures"))).toBe(false);
    expect(closedScanChanged(key, closedScanKey([...closed, bar(3)], "measures"))).toBe(true);
    expect(closedScanChanged(key, closedScanKey(closed, "other"))).toBe(true);
  });
});

describe("earliestMarkUnix", () => {
  it("uses range.start", () => {
    const unix = earliestMarkUnix([
      { trade: { signalTime: "2024-01-02T00:00:00Z", range: { start: "2024-01-01T00:00:00Z" } } },
      { trade: { signalTime: "2024-01-03T00:00:00Z", range: { start: "2024-01-03T00:00:00Z" } } },
    ]);
    expect(unix).toBe(Date.parse("2024-01-01T00:00:00Z") / 1000);
  });
});
