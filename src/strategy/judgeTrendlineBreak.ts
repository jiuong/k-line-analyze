import { classifyTrendlineBreak } from "../analyze/classifyTrendlineBreak.js";
import { stopBeyond, type SetupDirection } from "../utils/setupPrices.js";
import type { TradeManageBar } from "../utils/setupMeasure.js";
import type { TradeOpinion } from "./resolveTradeConflict.js";
import type { TradeJudge } from "./tradeManage.js";
import { isDecisiveBar, isTighterStop, opinionRelation } from "./judgeContext.js";

/** A countertrend line break tightens. It does not flatten. */
export function judgeTrendlineBreak(swingSpan = 2): TradeJudge {
  return (state) => opinions(state, swingSpan);
}

function opinions(state: TradeManageBar, swingSpan: number): readonly TradeOpinion[] {
  const found = classifyTrendlineBreak([...state.barsThroughClose], { swingSpan });
  const submitted: TradeOpinion[] = [];
  for (const item of found.results) {
    const signal = breakDirection(item.name);
    const broke = item.levels.find((level) => level.name === "BreakBar");
    if (!signal || !broke || !isDecisiveBar(state.bar, broke.time)) continue;
    if (opinionRelation(state.direction, signal) !== "against") continue;
    const extreme = state.direction === "up" ? state.bar.low : state.bar.high;
    const stop = stopBeyond(extreme, state.direction);
    if (!isTighterStop(state.direction, state.stop, stop)) continue;
    submitted.push({ role: "premise", relation: "against", act: "tighten", stop });
  }
  return submitted;
}

function breakDirection(name: string): SetupDirection | undefined {
  if (name === "bear_line_break") return "down";
  if (name === "bull_line_break") return "up";
  return undefined;
}
