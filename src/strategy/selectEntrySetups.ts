import { classifyBreakoutPullback } from "../analyze/classifyBreakoutPullback.js";
import { classifyDoubleTopBottom } from "../analyze/classifyDoubleTopBottom.js";
import { classifyFailedBreakout } from "../analyze/classifyFailedBreakout.js";
import { classifyMajorTrendReversal } from "../analyze/classifyMajorTrendReversal.js";
import { classifySecondEntry } from "../analyze/classifySecondEntry.js";
import { classifyWedge } from "../analyze/classifyWedge.js";
import type { Bar } from "../types/bars.js";
import type { AnalysisResult, AnalyzeResult } from "../types/analysis.js";
import type { SetupDirection } from "../utils/setupPrices.js";
import { fillSummary } from "../utils/summary.js";
import {
  resolveEntryStrategyConfig,
  type EntryStrategyConfig,
  type EntryStrategyRule,
  type LocationMatch,
  type PriceLocation,
  type SetupFamily,
  type SetupId,
  type TradeDirection,
} from "./entryStrategyConfig.js";
import { readHigherContext, type HigherContext, type HigherExtremes } from "./higherContext.js";

const SUMMARY =
  "regime={regime}; location={location}; family={family}; rule={ruleId}; setups={count}; higher={higherTimeframe}; entry={entryTimeframe}";

const FUNCTION_IDS: Record<SetupId, string> = {
  second_entry: "classifySecondEntry",
  failed_breakout: "classifyFailedBreakout",
  breakout_pullback: "classifyBreakoutPullback",
  wedge: "classifyWedge",
  major_trend_reversal: "classifyMajorTrendReversal",
  double_top_bottom: "classifyDoubleTopBottom",
};

export type SelectedSetup = {
  functionId: string;
  result: AnalyzeResult;
  direction: SetupDirection;
};

export type EntryPlan = {
  regime: HigherContext["regime"];
  location: PriceLocation;
  family: SetupFamily;
  extremes: HigherExtremes | null;
  ruleId: string | null;
  setups: SelectedSetup[];
  summary: string;
};

/**
 * Pick existing entry setups from the higher-timeframe regime.
 * Entry, stop, and target prices stay on the chosen classify result.
 */
export function selectEntrySetups(
  higherBars: Bar[],
  entryBars: Bar[],
  config?: Partial<EntryStrategyConfig>,
): EntryPlan {
  const resolved = resolveEntryStrategyConfig(config);
  const context = readHigherContext(higherBars, entryBars, {
    nearRatio: resolved.nearRatio,
    preferRangeOverTrend: resolved.preferRangeOverTrend,
    ignoreMinorTrend: resolved.ignoreMinorTrend,
    swingSpan: resolved.swingSpan,
  });
  const rule = matchRule(resolved.rules, context);
  const family: SetupFamily = rule?.family ?? "none";
  const setups = rule && family !== "none"
    ? collectSetups(entryBars, rule, resolved.swingSpan)
    : [];
  return {
    regime: context.regime,
    location: context.location,
    family,
    extremes: context.extremes,
    ruleId: rule?.id ?? null,
    setups,
    summary: fillSummary(SUMMARY, {
      regime: context.regime,
      location: context.location,
      family,
      ruleId: rule?.id ?? "-",
      count: setups.length,
      higherTimeframe: resolved.higherTimeframe,
      entryTimeframe: resolved.entryTimeframe,
    }),
  };
}

function matchRule(rules: readonly EntryStrategyRule[], context: HigherContext): EntryStrategyRule | null {
  if (context.regime === "unclear") return null;
  return rules.find(
    (rule) => rule.regime === context.regime && locationMatches(context.location, rule.location),
  ) ?? null;
}

function locationMatches(actual: PriceLocation, match: LocationMatch): boolean {
  if (match === "away_from_high") return actual !== "near_high";
  if (match === "away_from_low") return actual !== "near_low";
  return actual === match;
}

function collectSetups(
  bars: Bar[],
  rule: EntryStrategyRule,
  swingSpan: number | undefined,
): SelectedSetup[] {
  const seen = new Set<SetupId>();
  const setups: SelectedSetup[] = [];
  for (const id of rule.setups) {
    if (seen.has(id)) continue;
    seen.add(id);
    const analyzed = runSetup(id, bars, swingSpan);
    analyzed.results.forEach((result, index) => {
      const direction = directionOf(id, result, index, analyzed.evidence);
      if (direction === null || !allows(rule.direction, direction)) return;
      setups.push({ functionId: FUNCTION_IDS[id], result, direction });
    });
  }
  return setups;
}

function runSetup(id: SetupId, bars: Bar[], swingSpan: number | undefined): AnalysisResult<unknown> {
  const span = swingSpan === undefined ? undefined : { swingSpan };
  switch (id) {
    case "second_entry":
      return classifySecondEntry(bars, span);
    case "failed_breakout":
      return classifyFailedBreakout(bars);
    case "breakout_pullback":
      return classifyBreakoutPullback(bars, span);
    case "wedge":
      return classifyWedge(bars, span);
    case "major_trend_reversal":
      return classifyMajorTrendReversal(bars, span);
    case "double_top_bottom":
      return classifyDoubleTopBottom(bars, span);
  }
}

function directionOf(
  id: SetupId,
  result: AnalyzeResult,
  index: number,
  evidence: unknown,
): SetupDirection | null {
  if (result.name === "unclear") return null;
  if (!result.levels.some((level) => level.name === "Entry")) return null;
  if (id === "failed_breakout" || id === "breakout_pullback") {
    return directedEvidence(evidence, index);
  }
  return directionFromName(result.name);
}

function directedEvidence(evidence: unknown, index: number): SetupDirection | null {
  if (typeof evidence !== "object" || evidence === null || !("directions" in evidence)) return null;
  const directions = (evidence as { directions?: unknown }).directions;
  if (!Array.isArray(directions)) return null;
  const direction = directions[index];
  return direction === "up" || direction === "down" ? direction : null;
}

function directionFromName(name: string): SetupDirection | null {
  if (/^high\d+$/.test(name)) return "up";
  if (/^low\d+$/.test(name)) return "down";
  if (name === "double_bottom" || name === "wedge_bottom" || name === "bull_major_reversal") return "up";
  if (name === "double_top" || name === "wedge_top" || name === "bear_major_reversal") return "down";
  return null;
}

function allows(filter: TradeDirection, direction: SetupDirection): boolean {
  if (filter === "either") return true;
  if (filter === "long") return direction === "up";
  return direction === "down";
}
