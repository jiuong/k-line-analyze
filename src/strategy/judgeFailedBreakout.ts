import { classifyFailedBreakout } from "../analyze/classifyFailedBreakout.js";
import type { TradeManageBar } from "../utils/setupMeasure.js";
import type { TradeOpinion } from "./resolveTradeConflict.js";
import { entrySetup, isDecisiveBar, isJudgedBar, opinionRelation, samePosition } from "./judgeContext.js";

/** A matching failure against the position is an exit opinion. The fade itself is not. */
export function judgeFailedBreakout(state: TradeManageBar): readonly TradeOpinion[] {
  if (!isJudgedBar(state)) return [];
  const found = classifyFailedBreakout([...state.barsThroughClose]);
  const submitted: TradeOpinion[] = [];
  found.results.forEach((item, index) => {
    const setup = entrySetup(item);
    const signal = found.evidence.directions[index];
    if (!setup || !signal || !isDecisiveBar(state.bar, setup.signalTime)) return;
    if (!samePosition(state.position, setup)) return;
    if (opinionRelation(state.direction, signal) !== "against") return;
    submitted.push({ role: "premise", relation: "against", act: "exit" });
  });
  return submitted;
}
