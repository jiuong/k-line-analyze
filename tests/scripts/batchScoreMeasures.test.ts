import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { SCORE_FUNCTIONS } from "../../src/strategy/scoreCatalog.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const batchPath = path.join(root, "scripts", "batch_score_measures.json");

const WINDOW = {
  symbol: "XAUUSD",
  from: "2026-11-07T06:00",
  to: "2026-11-28T05:00",
} as const;

const TIMEFRAMES = ["M5", "H1"] as const;

const OTHER_FUNCTIONS = SCORE_FUNCTIONS.filter((item) => item.id !== "measureSecondEntry");

const OMITTED = [
  "judges",
  "judgeSets",
  "entryCount",
  "tickSize",
  "priceTolerance",
  "swingSpan",
  "overlap",
] as const;

type CaseRow = {
  label: string;
  symbol: string;
  timeframe: string;
  from: string;
  to: string;
  function: string;
  target?: string;
  trades: boolean;
  scaleOutAtR?: number;
  scaleOutFraction?: number;
  minRewardRisk?: number;
  breakevenAtR?: number;
};

describe("batch_score_measures", () => {
  const cases = JSON.parse(readFileSync(batchPath, "utf8")) as CaseRow[];

  it("covers each non-second-entry function on M5 and H1", () => {
    expect(OTHER_FUNCTIONS.map((item) => item.id)).toEqual([
      "measureFailedBreakout",
      "measureBreakoutPullback",
      "measureWedge",
      "measureMajorTrendReversal",
      "measureDoubleTopBottom",
    ]);
    expect(cases).toHaveLength(OTHER_FUNCTIONS.length * TIMEFRAMES.length);

    const expected = TIMEFRAMES.flatMap((timeframe) =>
      OTHER_FUNCTIONS.map((item) => ({
        function: item.id,
        timeframe,
        target: item.id === "measureFailedBreakout" ? "TP1" : undefined,
      })),
    );
    expect(
      cases.map((row) => ({
        function: row.function,
        timeframe: row.timeframe,
        target: row.target,
      })),
    ).toEqual(expected);
  });

  it("uses the shared XAUUSD window and omits second-entry knobs", () => {
    for (const row of cases) {
      expect(row.symbol).toBe(WINDOW.symbol);
      expect(row.from).toBe(WINDOW.from);
      expect(row.to).toBe(WINDOW.to);
      expect(row.label.length).toBeGreaterThan(0);
      expect(row.trades).toBe(true);
      if (row.function === "measureFailedBreakout") {
        expect(row.scaleOutAtR).toBe(1);
        expect(row.scaleOutFraction).toBe(0.5);
      } else {
        expect(row).not.toHaveProperty("scaleOutAtR");
      }
      if (row.function === "measureWedge") {
        expect(row.minRewardRisk).toBe(1);
      } else {
        expect(row).not.toHaveProperty("minRewardRisk");
      }
      if (row.function === "measureDoubleTopBottom") {
        expect(row.breakevenAtR).toBe(0.5);
      } else {
        expect(row).not.toHaveProperty("breakevenAtR");
      }
      for (const key of OMITTED) {
        expect(row).not.toHaveProperty(key);
      }
      if (row.function !== "measureFailedBreakout") {
        expect(row).not.toHaveProperty("target");
      }
    }
  });
});
