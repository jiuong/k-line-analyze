import type { Bar } from "../types/bars.js";
import type { AnalysisResult, AnalyzeResult, Level, LevelName } from "../types/analysis.js";
import {
  measureReport,
  tradeRangeFrom,
  type SetupCandidate,
  type SetupReport,
  type SetupTargetLevel,
} from "../utils/setupMeasure.js";
import type { SetupDirection } from "../utils/setupPrices.js";
import type { TakeProfitName } from "../utils/takeProfit.js";
import { attachTradeJudges, type TradeManageOptions } from "../strategy/tradeManage.js";
import { planManager, type PlanManageOptions } from "../utils/planManage.js";
import {
  classifyFailedBreakout,
  type ClassifyFailedBreakoutOptions,
} from "./classifyFailedBreakout.js";

const FUNCTION_ID = "measureFailedBreakout";

const TP_NAMES = ["TP1", "TP2", "TP3"] as const;

export type MeasureFailedBreakoutOptions = ClassifyFailedBreakoutOptions &
  TradeManageOptions &
  Pick<PlanManageOptions, "scaleOutAtR" | "scaleOutFraction"> & {
    /** Win-rate price. Omit to use `TP1`. */
    targetName?: TakeProfitName;
  };

/** Measure failed-breakout setups from `classifyFailedBreakout`. */
export function measureFailedBreakout(
  bars: Bar[],
  options?: MeasureFailedBreakoutOptions,
): SetupReport {
  const classified = classifyFailedBreakout(bars, options);
  return measureReport(
    FUNCTION_ID,
    bars,
    attachTradeJudges(
      failedBreakoutCandidates(classified, options?.targetName ?? "TP1", options),
      options?.judges,
    ),
  );
}

/** Entry candidates. `targetName` selects the win-rate price; default is `TP1`. */
export function failedBreakoutCandidates(
  classified: AnalysisResult<{ directions?: readonly SetupDirection[] }>,
  targetName: TakeProfitName = "TP1",
  plan?: Pick<PlanManageOptions, "scaleOutAtR" | "scaleOutFraction">,
): SetupCandidate[] {
  const directions = classified.evidence?.directions;
  const candidates: SetupCandidate[] = [];
  classified.results.forEach((item, index) => {
    const candidate = toCandidate(item, directions?.[index], targetName, plan);
    if (candidate) candidates.push(candidate);
  });
  return candidates;
}

function toCandidate(
  item: AnalyzeResult,
  direction: SetupDirection | undefined,
  targetName: TakeProfitName,
  plan?: Pick<PlanManageOptions, "scaleOutAtR" | "scaleOutFraction">,
): SetupCandidate | undefined {
  if (item.name !== "failed_breakout" || direction === undefined) return undefined;
  const entry = levelByName(item.levels, "Entry");
  const stop = levelByName(item.levels, "Stop");
  const target = levelByName(item.levels, targetName);
  const signal = levelByName(item.levels, "SignalBar");
  if (!entry || !stop || !target || !signal) return undefined;

  const targets: SetupTargetLevel[] = [];
  for (const name of TP_NAMES) {
    const level = levelByName(item.levels, name);
    if (level) targets.push({ name, price: level.price });
  }

  const manager = planManager(plan);
  return {
    basis: "failed_breakout",
    direction,
    signalTime: entry.time,
    signalPrice: signal.price,
    entry: entry.price,
    stop: stop.price,
    target: target.price,
    entryTime: entry.time,
    range: tradeRangeFrom(item.range),
    targets,
    ...(manager !== undefined ? { manager } : {}),
  };
}

function levelByName(levels: readonly Level[], name: LevelName): Level | undefined {
  return levels.find((level) => level.name === name);
}
