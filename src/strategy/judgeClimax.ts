import { classifyClimax } from "../analyze/classifyClimax.js";
import type { SetupDirection } from "../utils/setupPrices.js";
import type { TradeManageBar } from "../utils/setupMeasure.js";
import type { TradeOpinion } from "./resolveTradeConflict.js";
import { isDecisiveBar, opinionRelation } from "./judgeContext.js";

/** Half the position. The doubled-leg path is not used. */
export const CLIMAX_PARTIAL_FRACTION = 0.5;

/** Three with-trend bars submit a partial. An against climax submits nothing. */
export function judgeClimax(state: TradeManageBar): readonly TradeOpinion[] {
  const found = classifyClimax([...state.barsThroughClose]);
  const sources = found.evidence?.items ?? [];
  const submitted: TradeOpinion[] = [];
  found.results.forEach((item, index) => {
    if (sources[index]?.source !== "bars") return;
    const signal = climaxDirection(item.name);
    if (!signal || !item.range.end || !isDecisiveBar(state.bar, item.range.end)) return;
    if (opinionRelation(state.direction, signal) !== "with") return;
    submitted.push({
      role: "premise",
      relation: "with",
      act: "partial",
      fraction: CLIMAX_PARTIAL_FRACTION,
      price: state.bar.close,
    });
  });
  return submitted;
}

function climaxDirection(name: string): SetupDirection | undefined {
  if (name === "buy_climax") return "up";
  if (name === "sell_climax") return "down";
  return undefined;
}
