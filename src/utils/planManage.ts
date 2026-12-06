import type { SetupDirection } from "./setupPrices.js";
import {
  rewardRisk,
  type TradeAction,
  type TradeManager,
} from "./setupMeasure.js";

/** Post-fill rules shared by the measure functions that traded in the batch. */
export type PlanManageOptions = {
  /** Exit `scaleOutFraction` once favorable travel reaches this many R. */
  scaleOutAtR?: number;
  /** Fraction of the then-open size. Default 0.5 when `scaleOutAtR` is set. */
  scaleOutFraction?: number;
  /** Move the stop to the entry once favorable travel reaches this many R. */
  breakevenAtR?: number;
};

export function meetsMinRewardRisk(
  entry: number,
  stop: number,
  target: number,
  minRewardRisk: number | undefined,
): boolean {
  if (minRewardRisk === undefined) return true;
  const planned = rewardRisk(entry, stop, target);
  return planned.rewardRisk !== null && planned.rewardRisk + 1e-9 >= minRewardRisk;
}

/** One manager per candidate. No rule means no manager. */
export function planManager(options: PlanManageOptions | undefined): TradeManager | undefined {
  if (options === undefined) return undefined;
  const scaleAt = options.scaleOutAtR;
  const breakevenAt = options.breakevenAtR;
  if (scaleAt === undefined && breakevenAt === undefined) return undefined;
  const fraction = options.scaleOutFraction ?? 0.5;
  let scaled = false;
  let moved = false;
  return (state) => {
    const risk = Math.abs(state.entry - state.initialStop);
    if (!(risk > 0)) return undefined;
    const favorable =
      state.direction === "up" ? state.bar.high - state.entry : state.entry - state.bar.low;
    const traveled = favorable / risk;
    const actions: TradeAction[] = [];
    if (!moved && breakevenAt !== undefined && traveled >= breakevenAt) {
      moved = true;
      const tighter =
        state.direction === "up" ? state.entry > state.stop : state.entry < state.stop;
      if (tighter) actions.push({ kind: "adjust", stop: state.entry });
    }
    if (!scaled && scaleAt !== undefined && traveled >= scaleAt) {
      scaled = true;
      actions.push({
        kind: "exit",
        fraction,
        price: rPrice(state.direction, state.entry, risk, scaleAt),
      });
    }
    return actions.length === 0 ? undefined : actions;
  };
}

function rPrice(direction: SetupDirection, entry: number, risk: number, atR: number): number {
  return direction === "up" ? entry + atR * risk : entry - atR * risk;
}
