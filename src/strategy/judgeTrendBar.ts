import { closeLocation } from "../utils/barMetrics.js";
import { isBearTrendBar, isBullTrendBar } from "../utils/barPredicates.js";
import { stopBeyond, type SetupDirection } from "../utils/setupPrices.js";
import type { Bar } from "../types/bars.js";
import type { TradeManageBar } from "../utils/setupMeasure.js";
import type { TradeOpinion } from "./resolveTradeConflict.js";
import { isTighterStop, opinionRelation } from "./judgeContext.js";

const ADVERSE_THIRD = 1 / 3;

/** A with-trend bar tightens. An against close, including the adverse third, does not. */
export function judgeTrendBar(state: TradeManageBar): readonly TradeOpinion[] {
  const bull = isBullTrendBar(state.bar);
  const bear = isBearTrendBar(state.bar);
  if (bull === bear) return [];
  const signal: SetupDirection = bull ? "up" : "down";
  if (opinionRelation(state.direction, signal) !== "with") return [];
  if (inAdverseThird(state.bar, state.direction)) return [];
  const extreme = state.direction === "up" ? state.bar.low : state.bar.high;
  const stop = stopBeyond(extreme, state.direction);
  if (!isTighterStop(state.direction, state.stop, stop)) return [];
  return [{ role: "manage", relation: "with", act: "tighten", stop }];
}

function inAdverseThird(bar: Bar, direction: SetupDirection): boolean {
  const location = closeLocation(bar);
  return direction === "up" ? location < ADVERSE_THIRD : location > 1 - ADVERSE_THIRD;
}
