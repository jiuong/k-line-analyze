import { describe, expect, it } from "vitest";
import { classifyMicroDouble } from "../../src/analyze/classifyMicroDouble.js";
import type { Bar } from "../../src/types/bars.js";
import { judgeMicroDouble } from "../../src/strategy/judgeMicroDouble.js";
import { T0, manageState, positionOf } from "./judgeState.js";

function hl(index: number, high: number, low: number, close = (high + low) / 2): Bar {
  return { time: T0 + index * 60, open: low, high, low, close };
}

function topBars(): Bar[] {
  return [hl(0, 10, 8), hl(1, 10, 6), hl(2, 7, 4, 5)];
}

function bottomBars(): Bar[] {
  return [hl(0, 8, 4), hl(1, 10, 4), hl(2, 12, 6, 11)];
}

describe("judgeMicroDouble", () => {
  it("submits an exit opinion when a micro double top triggers against a long", () => {
    const bars = topBars();
    const item = classifyMicroDouble(bars).results[0]!;
    expect(judgeMicroDouble(manageState("up", bars, { position: positionOf(item) }))).toEqual([
      { role: "premise", relation: "against", act: "exit" },
    ]);
  });

  it("submits an exit opinion when a micro double bottom triggers against a short", () => {
    const bars = bottomBars();
    const item = classifyMicroDouble(bars).results.find((row) => row.name === "micro_double_bottom")!;
    expect(judgeMicroDouble(manageState("down", bars, { position: positionOf(item) }))).toEqual([
      { role: "premise", relation: "against", act: "exit" },
    ]);
  });

  it("submits nothing when the micro double agrees with the position", () => {
    const bars = topBars();
    const item = classifyMicroDouble(bars).results[0]!;
    expect(judgeMicroDouble(manageState("down", bars, { position: positionOf(item) }))).toEqual([]);
  });

  it("submits nothing for a different position or an entry that is not current", () => {
    const bars = topBars();
    const position = positionOf(classifyMicroDouble(bars).results[0]!);
    expect(judgeMicroDouble(manageState("up", bars, { position: { ...position, basis: "high2" } }))).toEqual([]);
    expect(judgeMicroDouble(manageState("up", bars, { position, bar: bars[0]! }))).toEqual([]);
  });
});
