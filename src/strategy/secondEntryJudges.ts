import { judgeClimax } from "./judgeClimax.js";
import { judgeDoji } from "./judgeDoji.js";
import { judgeExtremeRetest } from "./judgeExtremeRetest.js";
import { judgeInsideBar } from "./judgeInsideBar.js";
import { judgeReversalSignal } from "./judgeReversalSignal.js";
import { judgeSecondEntry } from "./judgeSecondEntry.js";
import { judgeSignalBar } from "./judgeSignalBar.js";
import { judgeTrendBar } from "./judgeTrendBar.js";
import { judgeTrendlineBreak } from "./judgeTrendlineBreak.js";
import { SECOND_ENTRY_JUDGES, type ScoreJudgeId } from "./scoreCatalog.js";
import type { TradeJudge } from "./tradeManage.js";

/**
 * Post-fill opinions for an H2 / L2 position.
 * Structural premise first, then the current bar.
 * These judges do not call each other.
 */
export const secondEntryJudges: readonly TradeJudge[] = [
  judgeTrendlineBreak(),
  judgeExtremeRetest(),
  judgeReversalSignal,
  judgeClimax,
  judgeSecondEntry,
  judgeTrendBar,
  judgeSignalBar,
  judgeInsideBar,
  judgeDoji,
];

/** `undefined` keeps the full list. A list is applied in catalog order, and `[]` attaches nothing. */
export function resolveSecondEntryJudges(
  selected: readonly ScoreJudgeId[] | undefined,
): readonly TradeJudge[] {
  if (SECOND_ENTRY_JUDGES.length !== secondEntryJudges.length) {
    throw new TypeError("score: judge catalog does not match secondEntryJudges");
  }
  if (selected === undefined) return secondEntryJudges;
  const wanted = new Set(selected);
  const resolved: TradeJudge[] = [];
  for (let index = 0; index < SECOND_ENTRY_JUDGES.length; index += 1) {
    if (wanted.has(SECOND_ENTRY_JUDGES[index]!.id)) {
      resolved.push(secondEntryJudges[index]!);
    }
  }
  return resolved;
}
