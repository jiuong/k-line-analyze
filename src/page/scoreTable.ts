import { toTimeString } from "../utils/time.js";

export const SCORE_METRICS = ["winRate", "expectancy", "avgPayoffRatio"] as const;

export type ScoreMetric = (typeof SCORE_METRICS)[number];

export type ScoreSortDirection = "asc" | "desc";

export type ScoreTableRow = {
  symbol: string;
  timeframe: string;
  range: string;
  functionId: string;
  winRate: number | null;
  expectancy: number | null;
  avgPayoffRatio: number | null;
  count: number;
  wins: number;
  losses: number;
  open: number;
  unfilled: number;
  error?: string;
};

export type ScoreSortKey =
  | "symbol"
  | "timeframe"
  | "range"
  | "functionId"
  | ScoreMetric;

const METRIC_KEYS = new Set<string>(SCORE_METRICS);

export function formatScoreRange(from: number, to: number | null): string {
  const end = to === null ? "now" : toTimeString(to);
  return `${toTimeString(from)} - ${end}`;
}

/** Dimension text sorts A–Z. Metric nulls stay last in both directions. */
export function sortScoreRows(
  rows: readonly ScoreTableRow[],
  key: ScoreSortKey,
  direction: ScoreSortDirection,
): ScoreTableRow[] {
  const factor = direction === "asc" ? 1 : -1;
  return [...rows].sort((left, right) => compareRow(left, right, key, factor));
}

function compareRow(
  left: ScoreTableRow,
  right: ScoreTableRow,
  key: ScoreSortKey,
  factor: number,
): number {
  if (METRIC_KEYS.has(key)) {
    return compareMetric(
      left[key as ScoreMetric],
      right[key as ScoreMetric],
      factor,
    );
  }
  const textKey = key as "symbol" | "timeframe" | "range" | "functionId";
  return left[textKey].localeCompare(right[textKey]) * factor;
}

function compareMetric(
  left: number | null,
  right: number | null,
  factor: number,
): number {
  if (left === null && right === null) return 0;
  if (left === null) return 1;
  if (right === null) return -1;
  return (left - right) * factor;
}
