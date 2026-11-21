import { isDoji } from "../utils/barPredicates.js";
import type { TradeManageBar } from "../utils/setupMeasure.js";
import type { TradeOpinion } from "./resolveTradeConflict.js";

/** Half the position. Written here only after the spec fixed the fraction. */
export const DOJI_PARTIAL_FRACTION = 0.5;

/** One partial at the close while a doji is in profit. */
export function judgeDoji(state: TradeManageBar): readonly TradeOpinion[] {
  if (!isDoji(state.bar)) return [];
  const inProfit =
    state.direction === "up"
      ? state.bar.close > state.averageEntry
      : state.bar.close < state.averageEntry;
  if (!inProfit) return [];
  return [
    {
      role: "manage",
      relation: "with",
      act: "partial",
      fraction: DOJI_PARTIAL_FRACTION,
      price: state.bar.close,
    },
  ];
}
