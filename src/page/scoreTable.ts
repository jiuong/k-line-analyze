import { SECOND_ENTRY_JUDGES } from "../strategy/scoreCatalog.js";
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
  /** Checkbox snapshot for this run. Empty when the row has no extra options. */
  setup?: string;
  error?: string;
};

export type ScoreSetup = {
  overlap: { partial: boolean; nested: boolean; outer: boolean };
  target?: string;
  entryCount?: number;
  /** Second entry judge ids. Omit when the function has no judges. */
  judges?: readonly string[];
};

/** A pinned snapshot. `sourceKey` ties it to one cell of one run. */
export type PinnedScoreRow = ScoreTableRow & { sourceKey: string };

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

/** Overlap, take-profit, entry count, and judges, in that order. */
export function formatScoreSetup(setup: ScoreSetup): string {
  const parts: string[] = [];
  const overlap = [
    setup.overlap.partial ? "部分重叠" : "",
    setup.overlap.nested ? "内嵌" : "",
    setup.overlap.outer ? "外包" : "",
  ].filter((label) => label !== "");
  if (overlap.length > 0) parts.push(overlap.join("、"));
  if (setup.target) parts.push(setup.target);
  if (setup.entryCount !== undefined) parts.push(`第${setup.entryCount}次`);
  if (setup.judges) parts.push(formatScoreJudges(setup.judges));
  return parts.join(" · ");
}

function formatScoreJudges(ids: readonly string[]): string {
  const selected = new Set(ids);
  const ordered = SECOND_ENTRY_JUDGES.filter((item) => selected.has(item.id));
  if (ordered.length === SECOND_ENTRY_JUDGES.length) return "judge 全选";
  if (ordered.length === 0) return "无 judge";
  return ordered.map((item) => item.label).join("、");
}

/** Identity of one result cell inside a single score run. */
export function scoreLiveKey(runId: string, row: ScoreTableRow): string {
  return [runId, row.symbol, row.timeframe, row.range, row.functionId].join("\0");
}

/** Append a snapshot. The same `sourceKey` does not add a second copy. */
export function pinScoreRow(
  pinned: readonly PinnedScoreRow[],
  row: ScoreTableRow,
  sourceKey: string,
): PinnedScoreRow[] {
  if (pinned.some((item) => item.sourceKey === sourceKey)) return pinned;
  return [...pinned, { ...row, sourceKey }];
}

export function unpinScoreRow(
  pinned: readonly PinnedScoreRow[],
  sourceKey: string,
): PinnedScoreRow[] {
  return pinned.filter((item) => item.sourceKey !== sourceKey);
}

/** Pinned snapshots stay in pin order. Only the live rows are sorted. */
export function mergePinnedScoreRows(
  pinned: readonly PinnedScoreRow[],
  live: readonly ScoreTableRow[],
  key: ScoreSortKey,
  direction: ScoreSortDirection,
): ScoreTableRow[] {
  return [...pinned, ...sortScoreRows(live, key, direction)];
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
