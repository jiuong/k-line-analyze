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
