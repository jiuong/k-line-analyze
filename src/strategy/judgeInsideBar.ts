import { isInsideBar } from "../utils/barPredicates.js";
import { stopBeyond } from "../utils/setupPrices.js";
import type { TradeManageBar } from "../utils/setupMeasure.js";
import type { TradeOpinion } from "./resolveTradeConflict.js";
import { isTighterStop } from "./judgeContext.js";

/** Tighten to the mother bar's adverse side when that side is tighter. */
export function judgeInsideBar(state: TradeManageBar): readonly TradeOpinion[] {
  const bars = state.barsThroughClose;
  const previous = bars.length < 2 ? undefined : bars[bars.length - 2];
  if (!isInsideBar(state.bar, previous) || previous === undefined) return [];
  const extreme = state.direction === "up" ? previous.low : previous.high;
  const stop = stopBeyond(extreme, state.direction);
  if (!isTighterStop(state.direction, state.stop, stop)) return [];
  return [{ role: "manage", relation: "with", act: "tighten", stop }];
}
