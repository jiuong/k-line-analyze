import { classifyReversalSignal } from "../analyze/classifyReversalSignal.js";
import type { SetupDirection } from "../utils/setupPrices.js";
import type { TradeManageBar } from "../utils/setupMeasure.js";
import type { TradeOpinion } from "./resolveTradeConflict.js";
import { isDecisiveBar, opinionRelation } from "./judgeContext.js";

/** An against three-bar reversal is an exit opinion. K3 alone does not flatten. */
export function judgeReversalSignal(state: TradeManageBar): readonly TradeOpinion[] {
  const found = classifyReversalSignal([...state.barsThroughClose]);
  const submitted: TradeOpinion[] = [];
  for (const item of found.results) {
    const signal = reversalDirection(item.name);
    const confirm = item.levels.find((level) => level.name === "Confirm");
    if (!signal || !confirm || !isDecisiveBar(state.bar, confirm.time)) continue;
    if (opinionRelation(state.direction, signal) !== "against") continue;
    submitted.push({ role: "premise", relation: "against", act: "exit" });
  }
  return submitted;
}

function reversalDirection(name: string): SetupDirection | undefined {
  if (name === "bull_reversal") return "up";
  if (name === "bear_reversal") return "down";
  return undefined;
}
