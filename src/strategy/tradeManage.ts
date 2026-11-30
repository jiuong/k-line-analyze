import type { SetupDirection } from "../utils/setupPrices.js";
import type { SetupCandidate, TradeAction, TradeManageBar, TradeManager } from "../utils/setupMeasure.js";
import { cycleSnapshot } from "./cycleSnapshot.js";
import { reversalSequence } from "./reversalSequence.js";
import { resolveTradeConflict, type TradeOpinion } from "./resolveTradeConflict.js";

export type { TradeAction, TradeManager, TradeOpinion };

export type TradeJudge = (state: TradeManageBar) => readonly TradeOpinion[];

export type TradeManageOptions = {
  judges?: readonly TradeJudge[];
};

/** Build the manager each measure attaches. An empty judge list never acts. */
export function assembleTradeManager(judges: readonly TradeJudge[]): TradeManager {
  if (!Array.isArray(judges)) {
    throw new TypeError("assembleTradeManager: judges must be an array");
  }
  for (const judge of judges) {
    if (typeof judge !== "function") {
      throw new TypeError("assembleTradeManager: each judge must be a function");
    }
  }
  const cycles = new Map<number, ReturnType<typeof cycleSnapshot>>();
  const stepsByBar = new Map<string, ReturnType<typeof reversalSequence>>();
  return (state) => {
    const opinions: TradeOpinion[] = [];
    for (const judge of judges) {
      const produced = judge(state);
      if (!Array.isArray(produced)) {
        throw new TypeError("assembleTradeManager: a judge must return an array");
      }
      opinions.push(...produced);
    }
    // No opinion means no action; skip the cycle and reversal classifiers.
    if (opinions.length === 0) return undefined;
    let cycle = cycles.get(state.bar.time);
    if (cycle === undefined) {
      cycle = cycleSnapshot(state.barsThroughClose);
      cycles.set(state.bar.time, cycle);
    }
    const stepsKey = `${state.bar.time}:${state.direction}`;
    let steps = stepsByBar.get(stepsKey);
    if (steps === undefined) {
      steps = reversalSequence(state.barsThroughClose, state.direction);
      stepsByBar.set(stepsKey, steps);
    }
    const actions = resolveTradeConflict({
      direction: state.direction,
      entry: state.entry,
      stop: state.stop,
      target: state.target,
      size: state.size,
      close: state.bar.close,
      inProfit:
        state.direction === "up"
          ? state.bar.close > state.averageEntry
          : state.bar.close < state.averageEntry,
      cycle,
      opinions,
      steps,
    });
    const normalized = normalizeJudgeResult(
      actions,
      state.direction,
      state.entry,
      state.stop,
      state.target,
      state.size,
    );
    return normalized.length === 0 ? undefined : normalized;
  };
}

/** Copy `manager` onto each candidate. `undefined` judges leaves the list unchanged. */
export function attachTradeJudges(
  candidates: readonly SetupCandidate[],
  judges: readonly TradeJudge[] | undefined,
): SetupCandidate[] {
  if (judges === undefined) return [...candidates];
  const manager = assembleTradeManager(judges);
  return candidates.map((candidate) => ({ ...candidate, manager }));
}

function normalizeJudgeResult(
  actions: readonly TradeAction[],
  direction: SetupDirection,
  entry: number,
  stop: number,
  target: number,
  size: number,
): TradeAction[] {
  if (!Array.isArray(actions)) {
    throw new TypeError("assembleTradeManager: a judge must return an array");
  }
  let adjust: TradeAction | undefined;
  const rest: TradeAction[] = [];
  let exitFraction = 0;
  for (const action of actions) {
    if (action === null || typeof action !== "object") {
      throw new TypeError("assembleTradeManager: each action must be an object");
    }
    if (action.kind === "adjust") {
      if (adjust !== undefined) {
        throw new TypeError("assembleTradeManager: a judge must return at most one adjust");
      }
      const nextStop = action.stop ?? stop;
      const nextTarget = action.target ?? target;
      assertFinite(nextStop, "adjust stop");
      assertFinite(nextTarget, "adjust target");
      if (direction === "up") {
        if (!(nextTarget > entry && nextStop < nextTarget)) {
          throw new TypeError(
            "assembleTradeManager: up adjust must keep target above entry and stop below target",
          );
        }
      } else if (!(nextTarget < entry && nextStop > nextTarget)) {
        throw new TypeError(
          "assembleTradeManager: down adjust must keep target below entry and stop above target",
        );
      }
      adjust = { kind: "adjust", stop: nextStop, target: nextTarget };
      continue;
    }
    if (action.kind === "exit") {
      if (!(size > 0)) {
        throw new TypeError("assembleTradeManager: exit requires an open position");
      }
      if (!Number.isFinite(action.fraction) || action.fraction <= 0 || action.fraction > 1) {
        throw new TypeError("assembleTradeManager: exit fraction must be in (0, 1]");
      }
      assertFinite(action.price, "exit price");
      exitFraction += action.fraction;
      rest.push({ kind: "exit", fraction: action.fraction, price: action.price });
      continue;
    }
    if (action.kind === "add") {
      if (!Number.isFinite(action.size) || action.size <= 0) {
        throw new TypeError("assembleTradeManager: add size must be a finite number > 0");
      }
      assertFinite(action.price, "add price");
      rest.push({ kind: "add", size: action.size, price: action.price });
      continue;
    }
    throw new TypeError("assembleTradeManager: unknown action");
  }
  if (exitFraction > 1) {
    throw new TypeError("assembleTradeManager: exit fractions must sum to at most 1");
  }
  return adjust === undefined ? rest : [adjust, ...rest];
}

function assertFinite(price: number, name: string): void {
  if (!Number.isFinite(price)) {
    throw new TypeError(`assembleTradeManager: ${name} must be finite`);
  }
}
