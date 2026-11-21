import { classifyDoubleTopBottom } from "../analyze/classifyDoubleTopBottom.js";
import type { SetupDirection } from "../utils/setupPrices.js";
import type { TradeManageBar } from "../utils/setupMeasure.js";
import type { TradeOpinion } from "./resolveTradeConflict.js";
import type { TradeJudge } from "./tradeManage.js";
import { entrySetup, isDecisiveBar, isJudgedBar, opinionRelation, samePosition } from "./judgeContext.js";

/** A matching neckline break against the position is an exit opinion. */
export function judgeDoubleTopBottom(swingSpan = 2): TradeJudge {
  return (state) => opinions(state, swingSpan);
}

function opinions(state: TradeManageBar, swingSpan: number): readonly TradeOpinion[] {
  if (!isJudgedBar(state)) return [];
  const found = classifyDoubleTopBottom([...state.barsThroughClose], { swingSpan });
  const submitted: TradeOpinion[] = [];
  for (const item of found.results) {
    const signal = doubleDirection(item.name);
    const setup = entrySetup(item);
    if (!signal || !setup || !isDecisiveBar(state.bar, setup.signalTime)) continue;
    if (!samePosition(state.position, setup)) continue;
    if (opinionRelation(state.direction, signal) !== "against") continue;
    submitted.push({ role: "premise", relation: "against", act: "exit" });
  }
  return submitted;
}

function doubleDirection(name: string): SetupDirection | undefined {
  if (name === "double_top") return "down";
  if (name === "double_bottom") return "up";
  return undefined;
}
