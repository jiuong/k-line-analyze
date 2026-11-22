import { isTakeProfitName, type TakeProfitName } from "../utils/takeProfit.js";

export const SCORE_FUNCTIONS = [
  { id: "measureSecondEntry", label: "Second entry", targets: ["TP1", "TP2", "TP3"] },
  { id: "measureFailedBreakout", label: "Failed breakout", targets: ["TP1", "TP2", "TP3"] },
  { id: "measureBreakoutPullback", label: "Breakout pullback", targets: [] },
  { id: "measureWedge", label: "Wedge", targets: [] },
  { id: "measureMajorTrendReversal", label: "Major trend reversal", targets: [] },
  { id: "measureDoubleTopBottom", label: "Double top/bottom", targets: [] },
] as const;

export type ScoreFunctionId = (typeof SCORE_FUNCTIONS)[number]["id"];

export type ScoreFunctionSpec = {
  id: ScoreFunctionId;
  label: string;
  targets: readonly TakeProfitName[];
};

export function isScoreFunctionId(value: string): value is ScoreFunctionId {
  return SCORE_FUNCTIONS.some((item) => item.id === value);
}

export function scoreFunctionById(id: ScoreFunctionId): ScoreFunctionSpec {
  const found = SCORE_FUNCTIONS.find((item) => item.id === id);
  if (!found) {
    throw new TypeError(`score: unknown function "${id}"`);
  }
  return { id: found.id, label: found.label, targets: found.targets };
}

/** Post-fill judges the score page can toggle for Second entry. Order matches `secondEntryJudges`. */
export const SECOND_ENTRY_JUDGES = [
  { id: "judgeTrendlineBreak", label: "趋势线突破" },
  { id: "judgeExtremeRetest", label: "极端回踩" },
  { id: "judgeReversalSignal", label: "反转信号" },
  { id: "judgeClimax", label: "高潮" },
  { id: "judgeSecondEntry", label: "Second entry" },
  { id: "judgeTrendBar", label: "趋势K" },
  { id: "judgeSignalBar", label: "信号K" },
  { id: "judgeInsideBar", label: "内包K" },
  { id: "judgeDoji", label: "十字星" },
] as const;

export type ScoreJudgeId = (typeof SECOND_ENTRY_JUDGES)[number]["id"];

export function isScoreJudgeId(value: string): value is ScoreJudgeId {
  return SECOND_ENTRY_JUDGES.some((item) => item.id === value);
}

export function assertScoreTarget(
  id: ScoreFunctionId,
  target: TakeProfitName | undefined,
): TakeProfitName | undefined {
  const spec = scoreFunctionById(id);
  if (spec.targets.length === 0) {
    if (target !== undefined) {
      throw new TypeError(`score: ${id} has a single target`);
    }
    return undefined;
  }
  const chosen = target ?? "TP1";
  if (!isTakeProfitName(chosen) || !spec.targets.includes(chosen)) {
    throw new TypeError(`score: ${id} has no ${String(target)}`);
  }
  return chosen;
}
