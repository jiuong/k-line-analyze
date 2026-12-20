import type { Bar } from "../types/bars.js";
import { rewardRisk, type SetupTrade } from "../utils/setupMeasure.js";
import { setupInOrder } from "../utils/setupPrices.js";
import { toTimeString } from "../utils/time.js";

export type ConfirmQuote = {
  /** Latest tradable price. Paper uses the newest bar price; live uses ask or bid. */
  price: number;
  bars: readonly Bar[];
  at: string;
};

export type EntryDecision =
  | { kind: "skip" }
  | { kind: "wait" }
  | { kind: "market"; price: number };

/** Decide a newly confirmed setup from the price and bars available now. */
export function decideEntry(
  trade: Pick<SetupTrade, "direction" | "signalTime" | "entry" | "stop" | "target">,
  quote: ConfirmQuote,
): EntryDecision {
  if (touchedExit(trade, quote.bars, quote.price, trade.signalTime)) return { kind: "skip" };
  const reached = trade.direction === "up" ? quote.price >= trade.entry : quote.price <= trade.entry;
  if (!reached) return { kind: "wait" };
  return { kind: "skip" };
}

/** After a wait, fill at the planned entry once a later price reaches it. */
export function waitReached(
  trade: Pick<SetupTrade, "direction" | "entry" | "stop" | "target">,
  quote: ConfirmQuote,
  confirmedAt: string,
): "wait" | "fill" | "miss" {
  if (touchedExit(trade, quote.bars, quote.price, confirmedAt, true)) return "miss";
  const later = quote.bars.filter((bar) => toTimeString(bar.time) > confirmedAt);
  const barHit = later.some((bar) =>
    trade.direction === "up" ? bar.high >= trade.entry : bar.low <= trade.entry,
  );
  const priceHit = trade.direction === "up" ? quote.price >= trade.entry : quote.price <= trade.entry;
  return barHit || priceHit ? "fill" : "wait";
}

export function withFillPrice(trade: SetupTrade, price: number): SetupTrade {
  const planned = rewardRisk(price, trade.activeStop, trade.activeTarget);
  return {
    ...trade,
    entry: price,
    risk: planned.risk,
    reward: planned.reward,
    rewardRisk: planned.rewardRisk,
    outcome: "open",
    remainingSize: trade.remainingSize > 0 ? trade.remainingSize : 1,
    maxRewardRisk: null,
  };
}

export function asPending(trade: SetupTrade): SetupTrade {
  return {
    ...trade,
    outcome: "unfilled",
    remainingSize: 0,
    maxRewardRisk: null,
    revisions: [],
    sizeMarks: [],
    workingOrders: [],
  };
}

function touchedExit(
  trade: Pick<SetupTrade, "direction" | "stop" | "target">,
  bars: readonly Bar[],
  price: number,
  fromTime: string,
  after = false,
): boolean {
  if (trade.direction === "up") {
    if (price <= trade.stop || price >= trade.target) return true;
  } else if (price >= trade.stop || price <= trade.target) {
    return true;
  }
  for (const bar of bars) {
    const time = toTimeString(bar.time);
    if (after ? time <= fromTime : time < fromTime) continue;
    if (trade.direction === "up") {
      if (bar.low <= trade.stop || bar.high >= trade.target) return true;
    } else if (bar.high >= trade.stop || bar.low <= trade.target) {
      return true;
    }
  }
  return false;
}
