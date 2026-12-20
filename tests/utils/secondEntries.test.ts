import { describe, expect, it } from "vitest";
import type { AnalyzeResult } from "../../src/types/analysis.js";
import type { Bar } from "../../src/types/bars.js";
import {
  findArmedSecondEntriesFrom,
  findSecondEntriesFrom,
  resolveProtectiveImpulse,
} from "../../src/utils/secondEntries.js";
import type { SwingLeg } from "../../src/utils/swingLegs.js";
import { toTimeString } from "../../src/utils/time.js";

const T0 = 1_700_000_000;

function bar(
  index: number,
  open: number,
  high: number,
  low: number,
  close: number,
): Bar {
  return { time: T0 + index * 60, open, high, low, close };
}

function timeAt(index: number): string {
  return toTimeString(T0 + index * 60);
}

function major(
  name: "bull_trend" | "bear_trend",
  startIndex: number,
  endIndex: number,
): AnalyzeResult {
  return {
    name,
    range: { start: timeAt(startIndex), end: timeAt(endIndex) },
    levels: [],
  };
}

/** Bull impulse, ABC pullback, HH resume — same shape as classifySecondEntry fixture. */
function abcBull(): Bar[] {
  return [
    bar(0, 50, 55, 48, 52),
    bar(1, 52, 54, 40, 42),
    bar(2, 22, 35, 20, 34),
    bar(3, 34, 55, 33, 54),
    bar(4, 54, 70, 53, 68),
    bar(5, 66, 67, 58, 59),
    bar(6, 59, 60, 50, 51),
    bar(7, 51, 58, 50.5, 57),
    bar(8, 57, 62, 56, 61),
    bar(9, 60, 61, 54, 55),
    bar(10, 55, 56, 52, 53),
    bar(11, 54, 72, 53, 71),
    bar(12, 71, 80, 70, 79),
    bar(13, 79, 78, 74, 75),
    bar(14, 75, 76, 73, 74),
  ];
}

/**
 * Mimic 2026-10-27 19:30: short bull major covering impulse only; later bounce
 * under P1 sits in a bear major — must not emit high2.
 *
 * Legs (swingSpan=1): bull 0→1, bear 1→2, bull 2→3 (H1), bear 3→4 deep under P1,
 * bull 4→5 (would-be H2 break), then more bars so resume never exceeds impulse high.
 */
function breakOutsideMajorBars(): Bar[] {
  return [
    bar(0, 100, 101, 90, 91), // swing low 90
    bar(1, 100, 110, 99, 108), // swing high 110 — bull impulse 90→110
    bar(2, 105, 106, 100, 101), // pullback low 100
    bar(3, 101, 109, 100.5, 108), // H1 high break of prior
    bar(4, 104, 105, 80, 82), // deep bear under P1=90
    bar(5, 82, 88, 81, 87), // bounce high break — Entry ~105? need adjacent break
    bar(6, 87, 89, 86, 88),
    bar(7, 88, 89, 85, 86),
    bar(8, 86, 87, 84, 85),
  ];
}

describe("findSecondEntriesFrom", () => {
  it("keeps high2 when break stays inside the impulse major", () => {
    const bars = abcBull();
    const majors = [major("bull_trend", 0, 14)];
    const hits = findSecondEntriesFrom(bars, majors, undefined);
    expect(hits).toHaveLength(1);
    expect(hits[0]!.bull).toBe(true);
    expect(hits[0]!.entryPrice).toBe(56);
    expect(hits[0]!.p1Price).toBe(20);
    expect(hits[0]!.p1Price).toBeLessThan(hits[0]!.entryPrice);
    expect(hits[0]).toMatchObject({
      p1RolledBack: false,
      priorLegHeld: true,
      windowHingeCount: 2,
    });
    expect(hits[0]!.depthRatio).toBeGreaterThan(0);
  });

  it("drops high2 when breakIndex is past the impulse parent major", () => {
    const bars = abcBull();
    // Impulse for the ABC window ends at index 4 (price 70); truncate major there so
    // the H2 break (~11) falls outside.
    const majors = [major("bull_trend", 0, 4), major("bear_trend", 5, 14)];
    const hits = findSecondEntriesFrom(bars, majors, undefined);
    expect(hits.filter((hit) => hit.bull)).toEqual([]);
  });

  it("drops high2 when stop (P1) is not below entry", () => {
    const bars = breakOutsideMajorBars();
    // Cover all bars with one bull major so only the stop-side gate can reject.
    const majors = [major("bull_trend", 0, 8)];
    const hits = findSecondEntriesFrom(bars, majors, undefined);
    for (const hit of hits) {
      if (!hit.bull) continue;
      expect(hit.p1Price).toBeLessThan(hit.entryPrice);
    }
  });

  it("returns the first pullback break when entryCount is 1", () => {
    const bars = abcBull();
    const majors = [major("bull_trend", 0, 14)];
    const first = findSecondEntriesFrom(bars, majors, undefined, { entryCount: 1 });
    const second = findSecondEntriesFrom(bars, majors, undefined);
    expect(first).toHaveLength(1);
    expect(first[0]!.breakIndex).toBeLessThan(second[0]!.breakIndex);
    expect(first[0]!.priorLegHeld).toBeNull();
    expect(second[0]!.priorLegHeld).toBe(true);
  });

  it("rejects a non-integer entryCount", () => {
    const bars = abcBull();
    expect(() =>
      findSecondEntriesFrom(bars, [major("bull_trend", 0, 14)], undefined, {
        entryCount: 0,
      }),
    ).toThrow(/entryCount/);
  });

  it("rejects non-integer entrySwingSpan", () => {
    const bars = abcBull();
    expect(() =>
      findSecondEntriesFrom(bars, [major("bull_trend", 0, 14)], undefined, {
        entrySwingSpan: 0,
      }),
    ).toThrow(/entrySwingSpan/);
  });

  it("arms high2 on the signal bar before the break", () => {
    const bars = [
      bar(0, 8, 10, 7, 9),
      bar(1, 9, 9, 8, 8.5),
      bar(2, 8.5, 9.5, 8.2, 9.4),
      bar(3, 9.4, 9.2, 8.4, 8.6),
    ];
    const armed = findArmedSecondEntriesFrom(bars, [major("bull_trend", 0, 3)], { entryCount: 2 });
    expect(armed).toHaveLength(1);
    expect(armed[0]).toMatchObject({ bull: true, priorIndex: 3, entryPrice: 9.2 });
  });

  it("emits one high2 when two pullbacks break before a new high", () => {
    const bars = [
      bar(0, 8, 10, 7, 9),
      bar(1, 9, 9, 8, 8.5),
      bar(2, 8.5, 9.5, 8.2, 9.4),
      bar(3, 9.4, 9.2, 8.4, 8.6),
      bar(4, 8.6, 9.6, 8.5, 9.5),
    ];
    const hits = findSecondEntriesFrom(bars, [major("bull_trend", 0, 4)], undefined);
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({
      bull: true,
      breakIndex: 4,
      entryPrice: 9.2,
      p2Price: 10,
      windowHingeCount: 2,
    });
    expect(hits[0]!.p1Price).toBeLessThan(hits[0]!.entryPrice);
  });

  it("resets the count when the first pullback break makes a new high", () => {
    const bars = [
      bar(0, 8, 10, 7, 9),
      bar(1, 9, 9, 8, 8.5),
      bar(2, 8.5, 12, 8.2, 11),
      bar(3, 11, 11, 10, 10.5),
    ];
    const hits = findSecondEntriesFrom(bars, [major("bull_trend", 0, 3)], undefined);
    expect(hits.filter((hit) => hit.bull)).toEqual([]);
    const first = findSecondEntriesFrom(bars, [major("bull_trend", 0, 3)], undefined, {
      entryCount: 1,
    });
    expect(first.map((hit) => hit.breakIndex)).toEqual([2]);
  });

  it("emits another high2 after the count resets", () => {
    const bars = [
      bar(0, 8, 10, 7, 9),
      bar(1, 9, 9, 8, 8.5),
      bar(2, 8.5, 12, 8.2, 11),
      bar(3, 11, 11, 10, 10.5),
      bar(4, 10.5, 11.5, 10.2, 11.4),
      bar(5, 11.4, 11.2, 10.6, 10.8),
      bar(6, 10.8, 11.6, 10.7, 11.5),
    ];
    const hits = findSecondEntriesFrom(bars, [major("bull_trend", 0, 6)], undefined);
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({
      bull: true,
      breakIndex: 6,
      entryPrice: 11.2,
      p2Price: 12,
    });
  });

  it("drops the break when P1 stays above the entry", () => {
    const bars = [
      bar(0, 119, 120, 115, 116),
      bar(1, 116, 118, 100, 117),
      bar(2, 117, 130, 125, 128),
      bar(3, 128, 90, 80, 85),
      bar(4, 85, 95, 84, 94),
      bar(5, 94, 88, 70, 72),
      bar(6, 72, 92, 86, 91),
    ];
    const hits = findSecondEntriesFrom(bars, [major("bull_trend", 0, 6)], undefined);
    expect(hits.filter((hit) => hit.bull)).toEqual([]);
  });

  it("keeps entry target prices stable after the hit first appears", () => {
    const bars = abcBull();
    let first:
      | {
          breakIndex: number;
          entryPrice: number;
          p1Price: number;
          p2Price: number;
          p3Price: number;
        }
      | undefined;
    for (let end = 5; end < bars.length; end += 1) {
      const prefix = bars.slice(0, end + 1);
      const hits = findSecondEntriesFrom(
        prefix,
        [major("bull_trend", 0, end)],
        undefined,
      );
      const bull = hits.find((hit) => hit.bull);
      if (!bull) continue;
      first = {
        breakIndex: bull.breakIndex,
        entryPrice: bull.entryPrice,
        p1Price: bull.p1Price,
        p2Price: bull.p2Price,
        p3Price: bull.p3Price,
      };
      break;
    }
    expect(first).toBeDefined();
    const final = findSecondEntriesFrom(
      bars,
      [major("bull_trend", 0, bars.length - 1)],
      undefined,
    ).find((hit) => hit.bull && hit.breakIndex === first!.breakIndex);
    expect(final).toMatchObject({
      entryPrice: first!.entryPrice,
      p1Price: first!.p1Price,
      p2Price: first!.p2Price,
      p3Price: first!.p3Price,
    });
  });

  it("walks P1 back when pullback violates the fine impulse start", () => {
    // Mirror of 10.27 afternoon: fine bear P1=100 violated by PB high 105 →
    // prior bear start 120; P2 stays fine end 80.
    const fineImpulse: SwingLeg = {
      direction: "bear",
      startIndex: 3,
      endIndex: 5,
      startPrice: 100,
      endPrice: 80,
    };
    const legs: SwingLeg[] = [
      {
        direction: "bear",
        startIndex: 0,
        endIndex: 1,
        startPrice: 120,
        endPrice: 95,
      },
      {
        direction: "bull",
        startIndex: 1,
        endIndex: 3,
        startPrice: 95,
        endPrice: 100,
      },
      fineImpulse,
      {
        direction: "bull",
        startIndex: 5,
        endIndex: 7,
        startPrice: 80,
        endPrice: 105,
      },
    ];
    const series = [
      bar(0, 119, 120, 118, 119),
      bar(1, 119, 119, 95, 96),
      bar(2, 96, 98, 95, 97),
      bar(3, 97, 100, 96, 99), // fine P1 bar
      bar(4, 99, 99.5, 85, 86),
      bar(5, 86, 87, 80, 81), // fine P2
      bar(6, 81, 90, 80.5, 89),
      bar(7, 89, 105, 88, 104), // PB high violates 100
      bar(8, 104, 104.5, 103, 103.5), // L2 break neighborhood
    ];
    const resolved = resolveProtectiveImpulse(
      series,
      legs,
      fineImpulse,
      false,
      8,
    );
    expect(resolved.p1Price).toBe(120);
    expect(resolved.p1Index).toBe(0);
    expect(resolved.p2Price).toBe(80);
    expect(resolved.p2Index).toBe(5);
  });

  it("keeps fine P1 when pullback does not violate the start", () => {
    const fineImpulse: SwingLeg = {
      direction: "bear",
      startIndex: 0,
      endIndex: 1,
      startPrice: 100,
      endPrice: 80,
    };
    const legs: SwingLeg[] = [fineImpulse];
    const series = [
      bar(0, 99, 100, 98, 99),
      bar(1, 99, 99, 80, 81),
      bar(2, 81, 90, 80.5, 89), // PB high 90 < 100
      bar(3, 89, 89.5, 88, 88.5),
    ];
    const resolved = resolveProtectiveImpulse(
      series,
      legs,
      fineImpulse,
      false,
      3,
    );
    expect(resolved.p1Price).toBe(100);
    expect(resolved.p2Price).toBe(80);
  });
});
