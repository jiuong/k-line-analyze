import { isOutsideBar } from "../utils/barPredicates.js";
import type { TradeManageBar } from "../utils/setupMeasure.js";
import type { TradeOpinion } from "./resolveTradeConflict.js";

/** An outside bar neither loosens the stop nor exits. */
export function judgeOutsideBar(state: TradeManageBar): readonly TradeOpinion[] {
  const bars = state.barsThroughClose;
  const previous = bars.length < 2 ? undefined : bars[bars.length - 2];
  if (!isOutsideBar(state.bar, previous)) return [];
  return [];
}
