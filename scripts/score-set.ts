import type { Bar } from "../src/types/bars.js";
import type { ScoreJudgeId, ScoreFunctionId } from "../src/strategy/scoreCatalog.js";
import {
  scoreEntrySetups,
  type PatternOverlap,
  type ScoreSetProgress,
} from "../src/strategy/scoreEntrySetups.js";
import type { SetupTrade } from "../src/utils/setupMeasure.js";
import type { TakeProfitName } from "../src/utils/takeProfit.js";

export type ScoreRow = {
  name: string;
  judges: ScoreJudgeId[];
  count: number;
  filled: number;
  wins: number;
  losses: number;
  open: number;
  unfilled: number;
  skipped: number;
  invalid: number;
  winRate: number | null;
  expectancy: number | null;
  avgPayoffRatio: number | null;
  error?: string;
  trades?: SetupTrade[];
};

export type ScoreJudgeSet = {
  name: string;
  ids: ScoreJudgeId[];
};

/** Fields `scoreSet` reads. A batch `Config` is a superset and can be passed through. */
export type ScoreSetConfig = {
  from: number;
  to: number | undefined;
  functionId: ScoreFunctionId;
  target: TakeProfitName | undefined;
  entryCount: number | undefined;
  overlap: PatternOverlap;
  swingSpan: number | undefined;
  tickSize: number | undefined;
  priceTolerance: number | undefined;
  entrySwingSpan: number | undefined;
  majorSwingSpan: number | undefined;
  minRewardRisk: number | undefined;
  scaleOutAtR: number | undefined;
  scaleOutFraction: number | undefined;
  breakevenAtR: number | undefined;
  includeTrades: boolean;
};

/** Plain copy posted to a worker. Drops batch-only fields such as judge specs. */
export function toScoreSetConfig(config: ScoreSetConfig): ScoreSetConfig {
  return {
    from: config.from,
    to: config.to,
    functionId: config.functionId,
    target: config.target,
    entryCount: config.entryCount,
    overlap: config.overlap,
    swingSpan: config.swingSpan,
    tickSize: config.tickSize,
    priceTolerance: config.priceTolerance,
    entrySwingSpan: config.entrySwingSpan,
    majorSwingSpan: config.majorSwingSpan,
    minRewardRisk: config.minRewardRisk,
    scaleOutAtR: config.scaleOutAtR,
    scaleOutFraction: config.scaleOutFraction,
    breakevenAtR: config.breakevenAtR,
    includeTrades: config.includeTrades,
  };
}

function emptyRow(name: string, judges: ScoreJudgeId[], error: string): ScoreRow {
  return {
    name,
    judges,
    count: 0,
    filled: 0,
    wins: 0,
    losses: 0,
    open: 0,
    unfilled: 0,
    skipped: 0,
    invalid: 0,
    winRate: null,
    expectancy: null,
    avgPayoffRatio: null,
    error,
  };
}

export function scoreSet(
  bars: Bar[],
  config: ScoreSetConfig,
  set: ScoreJudgeSet,
  onProgress?: (progress: ScoreSetProgress) => void,
): ScoreRow {
  try {
    const options = {
      from: config.from,
      ...(config.to !== undefined ? { to: config.to } : {}),
      functionId: config.functionId,
      ...(config.target !== undefined ? { target: config.target } : {}),
      ...(config.functionId === "measureSecondEntry"
        ? {
            judges: set.ids,
            ...(config.entryCount !== undefined ? { entryCount: config.entryCount } : {}),
          }
        : {}),
      ...(config.swingSpan !== undefined ? { swingSpan: config.swingSpan } : {}),
      ...(config.tickSize !== undefined ? { tickSize: config.tickSize } : {}),
      ...(config.priceTolerance !== undefined
        ? { priceTolerance: config.priceTolerance }
        : {}),
      ...(config.entrySwingSpan !== undefined
        ? { entrySwingSpan: config.entrySwingSpan }
        : {}),
      ...(config.majorSwingSpan !== undefined
        ? { majorSwingSpan: config.majorSwingSpan }
        : {}),
      ...(config.minRewardRisk !== undefined ? { minRewardRisk: config.minRewardRisk } : {}),
      ...(config.scaleOutAtR !== undefined ? { scaleOutAtR: config.scaleOutAtR } : {}),
      ...(config.scaleOutFraction !== undefined
        ? { scaleOutFraction: config.scaleOutFraction }
        : {}),
      ...(config.breakevenAtR !== undefined ? { breakevenAtR: config.breakevenAtR } : {}),
      overlap: config.overlap,
      ...(onProgress !== undefined ? { onProgress } : {}),
    };
    const report = scoreEntrySetups(bars, options);
    const stats = report.stats;
    return {
      name: set.name,
      judges: set.ids,
      count: stats.count,
      filled: stats.filled,
      wins: stats.wins,
      losses: stats.losses,
      open: stats.open,
      unfilled: stats.unfilled,
      skipped: report.skipped,
      invalid: report.invalid.length,
      winRate: stats.winRate,
      expectancy: stats.expectancy,
      avgPayoffRatio: stats.avgPayoffRatio,
      ...(config.includeTrades ? { trades: report.trades } : {}),
    };
  } catch (err) {
    return emptyRow(set.name, set.ids, err instanceof Error ? err.message : String(err));
  }
}
