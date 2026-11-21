import { classifyExtremeRetest } from "../analyze/classifyExtremeRetest.js";
import { stopBeyond, type SetupDirection } from "../utils/setupPrices.js";
import type { TradeManageBar } from "../utils/setupMeasure.js";
import type { TradeOpinion } from "./resolveTradeConflict.js";
import type { TradeJudge } from "./tradeManage.js";
import { isJudgedBar, isTighterStop, opinionRelation } from "./judgeContext.js";

/** A with-trend retest tightens to the outside of the retest price. */
export function judgeExtremeRetest(swingSpan = 2): TradeJudge {
  return (state) => opinions(state, swingSpan);
}

function opinions(state: TradeManageBar, swingSpan: number): readonly TradeOpinion[] {
  if (!isJudgedBar(state)) return [];
  const bars = [...state.barsThroughClose];
  const found = classifyExtremeRetest(bars, { swingSpan });
  const prior =
    bars.length > 1 ? classifyExtremeRetest(bars.slice(0, -1), { swingSpan }) : undefined;
  const seen = new Set((prior?.results ?? []).map(retestKey));
  const submitted: TradeOpinion[] = [];
  for (const item of found.results) {
    const key = retestKey(item);
    if (!key || seen.has(key)) continue;
    const retest = item.levels.find((level) => level.name === "Retest");
    if (!retest) continue;
    const signal: SetupDirection = item.name === "higher_low" ? "up" : "down";
    if (opinionRelation(state.direction, signal) !== "with") continue;
    const stop = stopBeyond(retest.price, state.direction);
    if (!isTighterStop(state.direction, state.stop, stop)) continue;
    submitted.push({ role: "premise", relation: "with", act: "tighten", stop });
  }
  return submitted;
}

function retestKey(item: { name: string; levels: readonly { name: string; time: string }[] }): string | undefined {
  if (item.name !== "higher_low" && item.name !== "lower_high") return undefined;
  const retest = item.levels.find((level) => level.name === "Retest");
  return retest ? `${item.name}@${retest.time}` : undefined;
}
