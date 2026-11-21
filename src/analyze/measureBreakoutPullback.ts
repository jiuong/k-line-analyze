import type { Bar } from "../types/bars.js";
import type { AnalysisResult, AnalyzeResult, Level, LevelName } from "../types/analysis.js";
import {
  measureReport,
  tradeRangeFrom,
  type SetupCandidate,
  type SetupReport,
} from "../utils/setupMeasure.js";
import type { SetupDirection } from "../utils/setupPrices.js";
import { attachTradeJudges, type TradeManageOptions } from "../strategy/tradeManage.js";
import {
  classifyBreakoutPullback,
  type ClassifyBreakoutPullbackOptions,
} from "./classifyBreakoutPullback.js";

const FUNCTION_ID = "measureBreakoutPullback";

/** Measure breakout-pullback setups from `classifyBreakoutPullback`. */
export function measureBreakoutPullback(
  bars: Bar[],
  options?: ClassifyBreakoutPullbackOptions & TradeManageOptions,
): SetupReport {
  const classified = classifyBreakoutPullback(bars, options);
  return measureReport(
    FUNCTION_ID,
    bars,
    attachTradeJudges(breakoutPullbackCandidates(classified), options?.judges),
  );
}

/** Entry candidates. The win-rate price is `Target`. */
export function breakoutPullbackCandidates(
  classified: AnalysisResult<{ directions?: readonly SetupDirection[] }>,
): SetupCandidate[] {
  const directions = classified.evidence?.directions;
  const candidates: SetupCandidate[] = [];
  classified.results.forEach((item, index) => {
    const candidate = toCandidate(item, directions?.[index]);
    if (candidate) candidates.push(candidate);
  });
  return candidates;
}

function toCandidate(
  item: AnalyzeResult,
  direction: SetupDirection | undefined,
): SetupCandidate | undefined {
  if (item.name !== "breakout_pullback" || direction === undefined) return undefined;
  const entry = levelByName(item.levels, "Entry");
  const stop = levelByName(item.levels, "Stop");
  const target = levelByName(item.levels, "Target");
  const signal = levelByName(item.levels, "SignalBar");
  if (!entry || !stop || !target || !signal) return undefined;

  return {
    basis: "breakout_pullback",
    direction,
    signalTime: entry.time,
    signalPrice: signal.price,
    entry: entry.price,
    stop: stop.price,
    target: target.price,
    entryTime: entry.time,
    range: tradeRangeFrom(item.range),
  };
}

function levelByName(levels: readonly Level[], name: LevelName): Level | undefined {
  return levels.find((level) => level.name === name);
}
