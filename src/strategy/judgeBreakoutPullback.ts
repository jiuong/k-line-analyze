import { classifyBreakoutPullback } from "../analyze/classifyBreakoutPullback.js";
import type { TradeManageBar } from "../utils/setupMeasure.js";
import type { TradeOpinion } from "./resolveTradeConflict.js";
import type { TradeJudge } from "./tradeManage.js";
import { entrySetup, isDecisiveBar, isJudgedBar, opinionRelation, samePosition } from "./judgeContext.js";

/** One extra unit when the pullback agrees with the open position. */
export const BREAKOUT_PULLBACK_ADD_SIZE = 1;

/** A matching pullback adds with the position and submits an exit opinion against it. */
export function judgeBreakoutPullback(swingSpan = 2): TradeJudge {
  return (state) => opinions(state, swingSpan);
}

function opinions(state: TradeManageBar, swingSpan: number): readonly TradeOpinion[] {
  if (!isJudgedBar(state)) return [];
  const found = classifyBreakoutPullback([...state.barsThroughClose], { swingSpan });
  const submitted: TradeOpinion[] = [];
  found.results.forEach((item, index) => {
    const setup = entrySetup(item);
    const signal = found.evidence.directions[index];
    if (!setup || !signal || !isDecisiveBar(state.bar, setup.signalTime)) return;
    if (!samePosition(state.position, setup)) return;
    const relation = opinionRelation(state.direction, signal);
    if (relation === "with") {
      submitted.push({ role: "premise", relation: "with", act: "add", size: BREAKOUT_PULLBACK_ADD_SIZE });
      return;
    }
    submitted.push({ role: "premise", relation: "against", act: "exit" });
  });
  return submitted;
}
