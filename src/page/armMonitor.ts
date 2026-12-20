import { classifySwingTrend } from "../analyze/classifySwingTrend.js";
import type { AnalyzeResult } from "../types/analysis.js";
import type { Bar, TimeFrame } from "../types/bars.js";
import { timeframeSeconds } from "../types/bars.js";
import { projectFibExtension } from "../utils/fibonacci.js";
import { countedEntryLabel, findArmedSecondEntriesFrom } from "../utils/secondEntries.js";
import { rewardRisk, type SetupTrade } from "../utils/setupMeasure.js";
import { toTimeString } from "../utils/time.js";
import type { TakeProfitName } from "../utils/takeProfit.js";
import type { ArmedSetup } from "./liveMonitor.js";
import type { ReviewRunOptions } from "./reviewModel.js";

const TP_RATIOS = [1, 1.272, 1.414, 1.618] as const;
const TP_INDEX: Record<TakeProfitName, number> = { TP1: 0, TP2: 1, TP3: 2, TP4: 3 };

/**
 * Second-entry setups whose signal bar is the last closed bar.
 * A major that has already ended still arms the developing opposite leg,
 * so the stop can rest before later bars confirm the new trend.
 */
export function armSecondEntrySetups(
  closed: readonly Bar[],
  timeframe: TimeFrame,
  options: ReviewRunOptions,
): ArmedSetup[] {
  const last = closed[closed.length - 1];
  if (!last || closed.length < 2) return [];
  const entryCount = options.entryCount ?? 2;
  const swing = classifySwingTrend([...closed]);
  const majors = swing.results.filter((row) => row.name === "bull_trend" || row.name === "bear_trend");
  const latest = majors[majors.length - 1];
  const spans: AnalyzeResult[] = [...swing.results];
  if (latest && latest.range.end !== undefined && latest.range.end < toTimeString(last.time)) {
    const lastTime = toTimeString(last.time);
    spans.push({
      ...latest,
      range: { start: latest.range.start, end: lastTime },
    });
    spans.push({
      name: latest.name === "bear_trend" ? "bull_trend" : "bear_trend",
      range: { start: latest.range.end, end: lastTime },
      summary: "",
      levels: [],
    });
  }
  const armed = findArmedSecondEntriesFrom(closed, spans, { entryCount });
  const entryTime = toTimeString(last.time + timeframeSeconds(timeframe));
  const targetName = options.targets?.measureSecondEntry ?? "TP1";
  return armed.map((hit) => {
    const direction = hit.bull ? "up" : "down";
    const target = projectFibExtension(hit.p1Price, hit.p2Price, hit.p3Price, TP_RATIOS)[TP_INDEX[targetName]]!.price;
    const planned = rewardRisk(hit.entryPrice, hit.stop, target);
    const signalTime = entryTime;
    const trade: SetupTrade = {
      basis: countedEntryLabel(hit.bull, entryCount),
      direction,
      signalTime,
      signalPrice: hit.bull ? last.high : last.low,
      entry: hit.entryPrice,
      stop: hit.stop,
      target,
      risk: planned.risk,
      reward: planned.reward,
      rewardRisk: planned.rewardRisk,
      maxRewardRisk: null,
      outcome: "unfilled",
      range: { start: toTimeString(last.time), end: entryTime },
      revisions: [],
      sizeMarks: [],
      workingOrders: [],
      activeStop: hit.stop,
      activeTarget: target,
      remainingSize: 0,
    };
    return { functionId: "measureSecondEntry", trade };
  });
}

export function priceAlreadyThrough(
  trade: Pick<SetupTrade, "direction" | "entry">,
  bar: Pick<Bar, "high" | "low"> | undefined,
): boolean {
  if (!bar) return false;
  return trade.direction === "up" ? bar.high >= trade.entry : bar.low <= trade.entry;
}
