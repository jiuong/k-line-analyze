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
import { countedEntrySide } from "../utils/secondEntries.js";
import { secondEntryJudges } from "../strategy/secondEntryJudges.js";
import { attachTradeJudges, type TradeManageOptions } from "../strategy/tradeManage.js";
import {
  classifySecondEntry,
  type ClassifySecondEntryOptions,
} from "./classifySecondEntry.js";

const FUNCTION_ID = "measureSecondEntry";

const TP_NAMES = ["TP1", "TP2", "TP3", "TP4"] as const;

export type MeasureSecondEntryOptions = ClassifySecondEntryOptions & TradeManageOptions & {
  /**
   * Precomputed `classifySecondEntry` result.
   * When set, skips another classify pass.
   */
  classified?: AnalysisResult;
  /** Win-rate price. Omit to use `TP1`. */
  targetName?: TakeProfitName;
};

/** Measure counted entries from `classifySecondEntry` (win-rate target = TP1). */
export function measureSecondEntry(
  bars: Bar[],
  options?: MeasureSecondEntryOptions,
): SetupReport {
  const classified = resolveClassified(bars, options);
  return measureReport(
    FUNCTION_ID,
    bars,
    attachTradeJudges(
      secondEntryCandidates(classified, options?.targetName ?? "TP1"),
      options?.judges ?? secondEntryJudges,
    ),
  );
}

/** Entry candidates. `targetName` selects the win-rate price; default is `TP1`. */
export function secondEntryCandidates(
  classified: AnalysisResult,
  targetName: TakeProfitName = "TP1",
): SetupCandidate[] {
  const candidates: SetupCandidate[] = [];
  for (const item of classified.results) {
    const candidate = toCandidate(item, targetName);
    if (candidate) candidates.push(candidate);
  }
  return candidates;
}

function resolveClassified(
  bars: Bar[],
  options?: MeasureSecondEntryOptions,
): AnalysisResult {
  if (options?.classified !== undefined) {
    if (
      options === null ||
      typeof options !== "object" ||
      Array.isArray(options)
    ) {
      throw new TypeError("measureSecondEntry: options must be an object");
    }
    const classified = options.classified;
    if (
      classified === null ||
      typeof classified !== "object" ||
      !Array.isArray(classified.results)
    ) {
      throw new TypeError(
        "measureSecondEntry: classified must be an AnalysisResult",
      );
    }
    return classified;
  }
  return classifySecondEntry(bars, options);
}

function toCandidate(
  item: AnalyzeResult,
  targetName: TakeProfitName,
): SetupCandidate | undefined {
  const side = countedEntrySide(item.name);
  if (!side) return undefined;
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

  const direction: SetupDirection = side === "high" ? "up" : "down";

  return {
    basis: item.name,
    direction,
    signalTime: entry.time,
    signalPrice: signal.price,
    entry: entry.price,
    stop: stop.price,
    target: target.price,
    entryTime: entry.time,
    range: tradeRangeFrom(item.range),
    tradeSpan: true,
    targets,
  };
}

function levelByName(levels: readonly Level[], name: LevelName): Level | undefined {
  return levels.find((level) => level.name === name);
}
