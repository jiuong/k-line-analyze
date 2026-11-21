import { signalBarFacts } from "../utils/barPredicates.js";
import { stopBeyond } from "../utils/setupPrices.js";
import type { Bar } from "../types/bars.js";
import type { TradeManageBar } from "../utils/setupMeasure.js";
import type { TradeOpinion } from "./resolveTradeConflict.js";
import { isTighterStop } from "./judgeContext.js";

/** Signal quality in the position's direction tightens. The opposite quality does not exit. */
export function judgeSignalBar(state: TradeManageBar): readonly TradeOpinion[] {
  const facts = signalBarFacts(state.bar, state.direction, previousBar(state));
  if (!facts.signalQuality) return [];
  const extreme = state.direction === "up" ? state.bar.low : state.bar.high;
  const stop = stopBeyond(extreme, state.direction);
  if (!isTighterStop(state.direction, state.stop, stop)) return [];
  return [{ role: "manage", relation: "with", act: "tighten", stop }];
}

function previousBar(state: TradeManageBar): Bar | undefined {
  const bars = state.barsThroughClose;
  if (bars.length < 2) return undefined;
  return bars[bars.length - 2];
}
