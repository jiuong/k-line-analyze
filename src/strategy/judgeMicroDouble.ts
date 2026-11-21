import { classifyMicroDouble } from "../analyze/classifyMicroDouble.js";
import type { SetupDirection } from "../utils/setupPrices.js";
import type { TradeManageBar } from "../utils/setupMeasure.js";
import type { TradeOpinion } from "./resolveTradeConflict.js";
import { entrySetup, isDecisiveBar, isJudgedBar, opinionRelation, samePosition } from "./judgeContext.js";

/** A matching micro double against the position is an exit opinion. */
export function judgeMicroDouble(state: TradeManageBar): readonly TradeOpinion[] {
  if (!isJudgedBar(state)) return [];
  const found = classifyMicroDouble([...state.barsThroughClose]);
  const submitted: TradeOpinion[] = [];
  for (const item of found.results) {
    const signal = microDirection(item.name);
    const setup = entrySetup(item);
    if (!signal || !setup || !isDecisiveBar(state.bar, setup.signalTime)) continue;
    if (!samePosition(state.position, setup)) continue;
    if (opinionRelation(state.direction, signal) !== "against") continue;
    submitted.push({ role: "premise", relation: "against", act: "exit" });
  }
  return submitted;
}

function microDirection(name: string): SetupDirection | undefined {
  if (name === "micro_double_top") return "down";
  if (name === "micro_double_bottom") return "up";
  return undefined;
}
