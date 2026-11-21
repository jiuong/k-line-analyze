import type { SetupDirection } from "../utils/setupPrices.js";
import type { TradeAction } from "../utils/setupMeasure.js";
import { isTighterStop } from "./judgeContext.js";

export type MarketForm = "spike" | "channel" | "range" | "swing";
export type MarketLocation = "extreme" | "middle";

export type CycleSnapshot = {
  form: MarketForm;
  location: MarketLocation;
};

export type OpinionRole = "premise" | "manage";
export type OpinionRelation = "with" | "against";
export type OpinionAct = "tighten" | "partial" | "exit" | "add" | "none";

export type TradeOpinion = {
  role: OpinionRole;
  relation: OpinionRelation;
  act: OpinionAct;
  stop?: number;
  fraction?: number;
  price?: number;
  size?: number;
};

export type ReversalSteps = {
  lineBreak: boolean;
  failedRetest: boolean;
  signalBar: boolean;
  followThrough: boolean;
};

export type ResolveConflictInput = {
  direction: SetupDirection;
  entry: number;
  stop: number;
  target: number;
  size: number;
  close: number;
  inProfit: boolean;
  cycle: CycleSnapshot;
  opinions: readonly TradeOpinion[];
  steps: ReversalSteps;
};

const FORMS = new Set<MarketForm>(["spike", "channel", "range", "swing"]);
const LOCATIONS = new Set<MarketLocation>(["extreme", "middle"]);
const ROLES = new Set<OpinionRole>(["premise", "manage"]);
const RELATIONS = new Set<OpinionRelation>(["with", "against"]);
const ACTS = new Set<OpinionAct>(["tighten", "partial", "exit", "add", "none"]);

type AgainstMode = "ignore" | "reduce" | "sequence";

/** Turn opinions, a cycle, and the four steps into at most one adjust plus exits and adds. */
export function resolveTradeConflict(input: ResolveConflictInput): TradeAction[] {
  assertInput(input);
  const mode = againstMode(input.cycle);
  const manageAllowed = !(input.cycle.form === "range" && input.cycle.location === "middle");
  const complete = stepsComplete(input.steps);
  const exiting = wantsExit(input.opinions, mode, complete);

  if (exiting) {
    assertOpen(input.size);
    return [{ kind: "exit", fraction: 1, price: exitPrice(input) }];
  }

  const stop = tighterStop(input, mode, manageAllowed);
  const exits = partials(input, mode, manageAllowed);
  const adds = additions(input, mode, complete);
  const actions: TradeAction[] = [];
  if (stop !== undefined) {
    actions.push({ kind: "adjust", stop, target: input.target });
  }
  actions.push(...exits, ...adds);
  return actions;
}

function againstMode(cycle: CycleSnapshot): AgainstMode {
  if (cycle.form === "range" && cycle.location === "middle") return "ignore";
  if (cycle.form === "spike") return "reduce";
  if (cycle.form === "channel") return cycle.location === "extreme" ? "reduce" : "ignore";
  return "sequence";
}

function stepsComplete(steps: ReversalSteps): boolean {
  return steps.lineBreak && steps.failedRetest && steps.signalBar && steps.followThrough;
}

function wantsExit(
  opinions: readonly TradeOpinion[],
  mode: AgainstMode,
  complete: boolean,
): boolean {
  return mode === "sequence" && complete && opinions.some(isAgainstExit);
}

function isAgainstExit(opinion: TradeOpinion): boolean {
  return opinion.role === "premise" && opinion.relation === "against" && opinion.act === "exit";
}

function exitPrice(input: ResolveConflictInput): number {
  const priced = input.opinions.find(
    (opinion) => isAgainstExit(opinion) && opinion.price !== undefined,
  );
  return priced?.price ?? input.close;
}

function tighterStop(
  input: ResolveConflictInput,
  mode: AgainstMode,
  manageAllowed: boolean,
): number | undefined {
  let best: number | undefined;
  for (const opinion of input.opinions) {
    if (!offersStop(opinion, mode, manageAllowed)) continue;
    const stop = opinion.stop!;
    if (!isTighterStop(input.direction, input.stop, stop)) continue;
    if (!stopRemainsValid(input.direction, input.entry, stop, input.target)) continue;
    if (best === undefined || isTighterStop(input.direction, best, stop)) best = stop;
  }
  return best;
}

function offersStop(opinion: TradeOpinion, mode: AgainstMode, manageAllowed: boolean): boolean {
  if (opinion.act !== "tighten" && opinion.act !== "exit") return false;
  if (opinion.stop === undefined) return false;
  if (opinion.role === "manage") return manageAllowed && opinion.act === "tighten";
  if (opinion.relation === "with") return opinion.act === "tighten";
  if (mode === "ignore") return false;
  if (opinion.act === "tighten") return true;
  return mode === "reduce" || mode === "sequence";
}

function stopRemainsValid(
  direction: SetupDirection,
  entry: number,
  stop: number,
  target: number,
): boolean {
  if (direction === "up") return target > entry && stop < target;
  return target < entry && stop > target;
}

function partials(
  input: ResolveConflictInput,
  mode: AgainstMode,
  manageAllowed: boolean,
): TradeAction[] {
  if (!input.inProfit) return [];
  const exits: TradeAction[] = [];
  let used = 0;
  for (const opinion of input.opinions) {
    if (opinion.act !== "partial" || !allowsPartial(opinion, mode, manageAllowed)) continue;
    const room = 1 - used;
    if (room <= 0) break;
    const fraction = Math.min(opinion.fraction!, room);
    if (fraction <= 0) continue;
    assertOpen(input.size);
    exits.push({ kind: "exit", fraction, price: opinion.price! });
    used += fraction;
  }
  return exits;
}

function allowsPartial(opinion: TradeOpinion, mode: AgainstMode, manageAllowed: boolean): boolean {
  if (opinion.role === "manage") return manageAllowed;
  if (opinion.relation === "with") return true;
  return mode !== "ignore";
}

function additions(
  input: ResolveConflictInput,
  mode: AgainstMode,
  complete: boolean,
): TradeAction[] {
  const againstLive = input.opinions.some(
    (opinion) =>
      opinion.role === "premise" &&
      opinion.relation === "against" &&
      opinion.act !== "none" &&
      mode !== "ignore",
  );
  if (againstLive && !complete) return [];
  const adds: TradeAction[] = [];
  for (const opinion of input.opinions) {
    if (opinion.role !== "premise" || opinion.relation !== "with" || opinion.act !== "add") {
      continue;
    }
    adds.push({ kind: "add", size: opinion.size!, price: opinion.price! });
  }
  return adds;
}

function assertOpen(size: number): void {
  if (!(size > 0)) {
    throw new TypeError("resolveTradeConflict: exit requires an open position");
  }
}

function assertInput(input: ResolveConflictInput): void {
  if (input === null || typeof input !== "object") {
    throw new TypeError("resolveTradeConflict: input must be an object");
  }
  if (input.direction !== "up" && input.direction !== "down") {
    throw new TypeError("resolveTradeConflict: direction must be up or down");
  }
  assertFinite(input.entry, "entry");
  assertFinite(input.stop, "stop");
  assertFinite(input.target, "target");
  assertFinite(input.close, "close");
  if (!Number.isFinite(input.size) || input.size < 0) {
    throw new TypeError("resolveTradeConflict: size must be a finite number >= 0");
  }
  if (typeof input.inProfit !== "boolean") {
    throw new TypeError("resolveTradeConflict: inProfit must be a boolean");
  }
  if (!FORMS.has(input.cycle?.form) || !LOCATIONS.has(input.cycle?.location)) {
    throw new TypeError("resolveTradeConflict: cycle is invalid");
  }
  if (!isSteps(input.steps)) {
    throw new TypeError("resolveTradeConflict: steps must be four booleans");
  }
  if (!Array.isArray(input.opinions)) {
    throw new TypeError("resolveTradeConflict: opinions must be an array");
  }
  for (const opinion of input.opinions) assertOpinion(opinion);
}

function isSteps(steps: ReversalSteps): boolean {
  return (
    steps !== null &&
    typeof steps === "object" &&
    typeof steps.lineBreak === "boolean" &&
    typeof steps.failedRetest === "boolean" &&
    typeof steps.signalBar === "boolean" &&
    typeof steps.followThrough === "boolean"
  );
}

function assertOpinion(opinion: TradeOpinion): void {
  if (opinion === null || typeof opinion !== "object") {
    throw new TypeError("resolveTradeConflict: each opinion must be an object");
  }
  if (!ROLES.has(opinion.role) || !RELATIONS.has(opinion.relation) || !ACTS.has(opinion.act)) {
    throw new TypeError("resolveTradeConflict: opinion fields are invalid");
  }
  if (opinion.act === "none") return;
  if (opinion.act === "tighten" || (opinion.act === "exit" && opinion.stop !== undefined)) {
    if (opinion.act === "tighten") assertFinite(opinion.stop, "stop");
    else if (opinion.stop !== undefined) assertFinite(opinion.stop, "stop");
  }
  if (opinion.act === "partial") {
    if (!Number.isFinite(opinion.fraction) || opinion.fraction! <= 0 || opinion.fraction! > 1) {
      throw new TypeError("resolveTradeConflict: partial fraction must be in (0, 1]");
    }
    assertFinite(opinion.price, "price");
  }
  if (opinion.act === "add") {
    if (!Number.isFinite(opinion.size) || opinion.size! <= 0) {
      throw new TypeError("resolveTradeConflict: add size must be a finite number > 0");
    }
    assertFinite(opinion.price, "price");
  }
  if (opinion.act === "exit" && opinion.price !== undefined) assertFinite(opinion.price, "price");
}

function assertFinite(value: number | undefined, name: string): void {
  if (!Number.isFinite(value)) {
    throw new TypeError(`resolveTradeConflict: ${name} must be finite`);
  }
}
