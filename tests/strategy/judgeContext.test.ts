import { describe, expect, it } from "vitest";
import type { Bar } from "../../src/types/bars.js";
import {
  entrySetup,
  isDecisiveBar,
  isJudgedBar,
  isTighterStop,
  opinionRelation,
  samePosition,
} from "../../src/strategy/judgeContext.js";
import { toTimeString } from "../../src/utils/time.js";

const T0 = 1_700_000_000;

function candle(index: number): Bar {
  return { time: T0 + index * 60, open: 10, high: 11, low: 9, close: 10 };
}

const position = {
  basis: "high2",
  signalTime: toTimeString(T0),
  signalPrice: 10,
  range: { start: toTimeString(T0), end: toTimeString(T0 + 120) },
};

describe("judgeContext", () => {
  it("matches the position direction and rejects an unknown direction", () => {
    expect(opinionRelation("up", "up")).toBe("with");
    expect(opinionRelation("down", "up")).toBe("against");
    expect(() => opinionRelation("up", "flat" as "up")).toThrow(TypeError);
  });

  it("builds a setup only when Entry is present", () => {
    const setup = entrySetup({
      name: "failed_breakout",
      range: { start: toTimeString(T0), end: toTimeString(T0 + 60) },
      levels: [{ name: "Entry", time: toTimeString(T0 + 60) }],
    });
    expect(setup).toEqual({
      basis: "failed_breakout",
      signalTime: toTimeString(T0 + 60),
      range: { start: toTimeString(T0), end: toTimeString(T0 + 60) },
    });
    expect(entrySetup({ name: "wedge_top", range: { start: toTimeString(T0) }, levels: [] })).toBeUndefined();
  });

  it("requires basis, signal time, and range together", () => {
    expect(samePosition(position, position)).toBe(true);
    expect(samePosition(position, { ...position, basis: "low2" })).toBe(false);
    expect(samePosition(position, { ...position, signalTime: toTimeString(T0 + 60) })).toBe(false);
    expect(samePosition(position, { ...position, range: { start: position.range.start } })).toBe(false);
  });

  it("accepts an opinion only on the decisive bar", () => {
    expect(isDecisiveBar(candle(1), toTimeString(T0 + 60))).toBe(true);
    expect(isDecisiveBar(candle(1), toTimeString(T0))).toBe(false);
    const bars = [candle(0), candle(1)];
    expect(isJudgedBar({ bar: bars[1]!, barsThroughClose: bars })).toBe(true);
    expect(isJudgedBar({ bar: bars[0]!, barsThroughClose: bars })).toBe(false);
  });

  it("treats a stop as tighter only when it moves toward the profit side", () => {
    expect(isTighterStop("up", 8, 9)).toBe(true);
    expect(isTighterStop("up", 8, 8)).toBe(false);
    expect(isTighterStop("down", 12, 11)).toBe(true);
    expect(isTighterStop("down", 12, 13)).toBe(false);
    expect(isTighterStop("up", 8, Number.NaN)).toBe(false);
    expect(() => isTighterStop("flat" as "up", 8, 9)).toThrow(TypeError);
  });
});
