import { classifyMajorTrendReversal } from "../analyze/classifyMajorTrendReversal.js";
import type { SetupDirection } from "../utils/setupPrices.js";
import type { TradeManageBar } from "../utils/setupMeasure.js";
import type { TradeOpinion } from "./resolveTradeConflict.js";
import type { TradeJudge } from "./tradeManage.js";
import { entrySetup, isDecisiveBar, isJudgedBar, opinionRelation, samePosition } from "./judgeContext.js";

/** A matching major reversal against the position is an exit opinion. */
export function judgeMajorTrendReversal(swingSpan = 2): TradeJudge {
  return (state) => opinions(state, swingSpan);
}

function opinions(state: TradeManageBar, swingSpan: number): readonly TradeOpinion[] {
  if (!isJudgedBar(state)) return [];
  const found = classifyMajorTrendReversal([...state.barsThroughClose], { swingSpan });
  const submitted: TradeOpinion[] = [];
  for (const item of found.results) {
    const signal = reversalDirection(item.name);
    const setup = entrySetup(item);
    if (!signal || !setup || !isDecisiveBar(state.bar, setup.signalTime)) continue;
    if (!samePosition(state.position, setup)) continue;
    if (opinionRelation(state.direction, signal) !== "against") continue;
    submitted.push({ role: "premise", relation: "against", act: "exit" });
  }
  return submitted;
}

function reversalDirection(name: string): SetupDirection | undefined {
  if (name === "bull_major_reversal") return "up";
  if (name === "bear_major_reversal") return "down";
  return undefined;
}
