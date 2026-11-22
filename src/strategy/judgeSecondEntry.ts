import { classifySecondEntry } from "../analyze/classifySecondEntry.js";
import type { SetupDirection } from "../utils/setupPrices.js";
import type { TradeManageBar } from "../utils/setupMeasure.js";
import type { TradeOpinion } from "./resolveTradeConflict.js";
import { isDecisiveBar, isJudgedBar, opinionRelation } from "./judgeContext.js";

/** One extra unit. Only the default H2 / L2 count is an add. */
export const SECOND_ENTRY_ADD_SIZE = 1;

/** A with-trend second entry adds. The opposite entry does not exit. */
export function judgeSecondEntry(state: TradeManageBar): readonly TradeOpinion[] {
  if (!isJudgedBar(state)) return [];
  const bars = [...state.barsThroughClose];
  const found = classifySecondEntry(bars);
  const prior = bars.length > 1 ? classifySecondEntry(bars.slice(0, -1)) : undefined;
  const seen = new Set((prior?.results ?? []).map(entryKey));
  const submitted: TradeOpinion[] = [];
  for (const item of found.results) {
    const entry = item.levels.find((level) => level.name === "Entry");
    const key = entryKey(item);
    const signal = entryDirection(item.name);
    if (!entry || !key || !signal || seen.has(key)) continue;
    if (!isDecisiveBar(state.bar, entry.time)) continue;
    if (opinionRelation(state.direction, signal) !== "with") continue;
    submitted.push({
      role: "premise",
      relation: "with",
      act: "add",
      size: SECOND_ENTRY_ADD_SIZE,
      price: entry.price,
    });
  }
  return submitted;
}

function entryKey(item: { name: string; levels: readonly { name: string; time: string }[] }): string | undefined {
  const signal = entryDirection(item.name);
  const entry = item.levels.find((level) => level.name === "Entry");
  return signal && entry ? `${item.name}@${entry.time}` : undefined;
}

function entryDirection(name: string): SetupDirection | undefined {
  if (name === "high2") return "up";
  if (name === "low2") return "down";
  return undefined;
}
