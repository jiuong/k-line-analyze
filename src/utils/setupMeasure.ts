import type { Bar, TimeString } from "../types/bars.js";
import { samplesForBar } from "./barTouchPath.js";
import { setupInOrder, type SetupDirection } from "./setupPrices.js";
import { toTimeString } from "./time.js";

export type SetupOutcome = "win" | "loss" | "open" | "unfilled";

export type TradeAction =
  | { kind: "adjust"; stop?: number; target?: number }
  | { kind: "exit"; fraction: number; price: number }
  | { kind: "add"; size: number; price: number };

/** Identity of the setup that opened the position. Copied from `SetupCandidate`. */
export type TradePosition = {
  basis: string;
  signalTime: TimeString;
  signalPrice: number;
  range: { start: TimeString; end?: TimeString };
};

export type TradeManageBar = {
  direction: SetupDirection;
  /** This position's setup identity. Not the extra facts kept in `context`. */
  position: TradePosition;
  entry: number;
  averageEntry: number;
  size: number;
  stop: number;
  target: number;
  initialStop: number;
  initialTarget: number;
  entryTime: TimeString;
  fillTime: TimeString;
  /** First measured bar through `bar`, inclusive. No later bars. */
  barsThroughClose: readonly Bar[];
  barsBeforeEntry: readonly Bar[];
  barsFromEntry: readonly Bar[];
  bar: Bar;
  context?: Readonly<Record<string, unknown>>;
};

/** One close. `undefined` or `[]` means no action. */
export type TradeManager = (state: TradeManageBar) => readonly TradeAction[] | undefined;

export type TradeLevelMark = {
  time: TimeString;
  stop: number;
  target: number;
};

export type TradeSizeMark = {
  time: TimeString;
  kind: "exit" | "add";
  price: number;
  size: number;
  remaining: number;
  averageEntry: number;
};

export type WorkingOrder = {
  kind: "exit" | "add";
  price: number;
  size: number;
  placedAt: TimeString;
};

/** Filled exit that flattened the position. Absent while open or unfilled. */
export type TradeExit = {
  time: TimeString;
  price: number;
};

export type SetupTrade = {
  basis: string;
  direction: SetupDirection;
  signalTime: TimeString;
  signalPrice: number;
  entry: number;
  stop: number;
  target: number;
  risk: number;
  reward: number;
  rewardRisk: number | null;
  /**
   * Max favorable excursion / risk from fill through the same window as
   * `outcome` (until stop or target, or end of bars). Null when unfilled or risk <= 0.
   */
  maxRewardRisk: number | null;
  outcome: SetupOutcome;
  /** Span for overlay Entry/Stop/Target segments (pattern or entry→exit). */
  range: { start: TimeString; end?: TimeString };
  /** Full-position stop/target changes. Empty when no manager ran. */
  revisions: readonly TradeLevelMark[];
  /** Filled exit and add orders. Empty when no manager ran. */
  sizeMarks: readonly TradeSizeMark[];
  /** Resting exit and add orders. Empty when no manager ran. */
  workingOrders: readonly WorkingOrder[];
  /** Stop in force at exit or at the end of the bars. */
  activeStop: number;
  /** Target in force at exit or at the end of the bars. */
  activeTarget: number;
  /** Size still open. `1` while open, `0` when flat or never filled. */
  remainingSize: number;
  /** Price and time of the exit that flattened a win or loss. */
  exit?: TradeExit;
  /** Optional extra target lines (name + price) for overlay labels. */
  targets?: SetupTargetLevel[];
  context?: Record<string, unknown>;
};

export type SetupStats = {
  count: number;
  filled: number;
  wins: number;
  losses: number;
  open: number;
  unfilled: number;
  winRate: number | null;
  avgRewardRisk: number | null;
};

/** A triggered setup whose stop / entry / target are not in trade order. */
export type InvalidSignal = {
  basis: string;
  direction: SetupDirection;
  signalTime: TimeString;
  signalPrice: number;
  entry: number;
  stop: number;
  target: number;
  range: { start: TimeString; end?: TimeString };
  targets?: SetupTargetLevel[];
};

export type SetupTargetLevel = {
  name: string;
  price: number;
};

export type SetupCandidate = {
  basis: string;
  direction: SetupDirection;
  signalTime: TimeString;
  signalPrice: number;
  entry: number;
  stop: number;
  target: number;
  entryTime: TimeString;
  range: { start: TimeString; end?: TimeString };
  /**
   * When true, overlay `range` is entry bar → exit bar (stop/target hit, or
   * last bar while open). Default keeps the classify pattern span.
   */
  tradeSpan?: boolean;
  /** Extra target lines for overlay (e.g. TP1–TP4). Win-rate still uses `target`. */
  targets?: readonly SetupTargetLevel[];
  context?: Record<string, unknown>;
  /** Post-fill manager. The scan calls it while size remains. */
  manager?: TradeManager;
};

export type SetupReport = {
  functionId: string;
  trades: SetupTrade[];
  /** Signals that cannot reach a target beyond entry. Not in `stats`. */
  invalid: InvalidSignal[];
  stats: SetupStats;
  byBasis: Record<string, SetupStats>;
};

export type ResolveOutcomePrices = {
  direction: SetupDirection;
  entry: number;
  stop: number;
  target: number;
  entryTime: TimeString;
  /** Post-fill manager. Called on each closed bar that still has size. */
  manager?: TradeManager;
  /** Setup identity passed to the manager. Omitted callers get a synthetic one. */
  position?: TradePosition;
  context?: Readonly<Record<string, unknown>>;
};

function assertFinite(price: number, name: string): void {
  if (!Number.isFinite(price)) {
    throw new TypeError(`${name}: price must be finite`);
  }
}

function assertDirection(direction: SetupDirection): void {
  if (direction !== "up" && direction !== "down") {
    throw new TypeError("resolveOutcome: direction must be up or down");
  }
}

/**
 * Ordered triples become trades. Anything else is an invalid signal:
 * no outcome scan and no win-rate stats.
 */
export function settleSetup(
  bars: readonly Bar[],
  candidate: SetupCandidate,
): { trade: SetupTrade } | { invalid: InvalidSignal } {
  const range = tradeRangeFrom(candidate.range);
  if (
    !setupInOrder(
      candidate.direction,
      candidate.entry,
      candidate.stop,
      candidate.target,
    )
  ) {
    return {
      invalid: {
        basis: candidate.basis,
        direction: candidate.direction,
        signalTime: candidate.signalTime,
        signalPrice: candidate.signalPrice,
        entry: candidate.entry,
        stop: candidate.stop,
        target: candidate.target,
        range,
        ...(candidate.targets !== undefined ? { targets: [...candidate.targets] } : {}),
      },
    };
  }
  const planned = rewardRisk(candidate.entry, candidate.stop, candidate.target);
  const settled = resolveTradeResult(bars, {
    direction: candidate.direction,
    entry: candidate.entry,
    stop: candidate.stop,
    target: candidate.target,
    entryTime: candidate.entryTime,
    manager: candidate.manager,
    position: tradePositionFromCandidate(candidate),
    context: candidate.context,
  });
  const tradeRange = candidate.tradeSpan
    ? {
        start: candidate.entryTime,
        end: settled.exitTime ?? candidate.entryTime,
      }
    : range;
  const trade: SetupTrade = {
    basis: candidate.basis,
    direction: candidate.direction,
    signalTime: candidate.signalTime,
    signalPrice: candidate.signalPrice,
    entry: candidate.entry,
    stop: candidate.stop,
    target: candidate.target,
    risk: planned.risk,
    reward: planned.reward,
    rewardRisk: planned.rewardRisk,
    maxRewardRisk:
      settled.outcome === "unfilled" || planned.risk <= 0
        ? null
        : settled.maxFavorable / planned.risk,
    outcome: settled.outcome,
    range: tradeRange,
    revisions: settled.revisions,
    sizeMarks: settled.sizeMarks,
    workingOrders: settled.workingOrders,
    activeStop: settled.activeStop,
    activeTarget: settled.activeTarget,
    remainingSize: settled.remainingSize,
  };
  const exit = tradeExitFromResult(settled);
  if (exit) trade.exit = exit;
  if (candidate.targets !== undefined) trade.targets = [...candidate.targets];
  if (candidate.context !== undefined) trade.context = candidate.context;
  return { trade };
}

export function measureReport(
  functionId: string,
  bars: readonly Bar[],
  candidates: readonly SetupCandidate[],
): SetupReport {
  const trades: SetupTrade[] = [];
  const invalid: InvalidSignal[] = [];
  for (const candidate of candidates) {
    const settled = settleSetup(bars, candidate);
    if ("trade" in settled) trades.push(settled.trade);
    else invalid.push(settled.invalid);
  }
  const { stats, byBasis } = summarizeTrades(trades);
  return { functionId, trades, invalid, stats, byBasis };
}

/** Copy the candidate fields that identify this position. */
export function tradePositionFromCandidate(candidate: SetupCandidate): TradePosition {
  return {
    basis: candidate.basis,
    signalTime: candidate.signalTime,
    signalPrice: candidate.signalPrice,
    range: tradeRangeFrom(candidate.range),
  };
}

/** Copy a classify result's span onto a trade for overlay segments. */
export function tradeRangeFrom(
  range: { start: TimeString; end?: TimeString },
): { start: TimeString; end?: TimeString } {
  return range.end === undefined
    ? { start: range.start }
    : { start: range.start, end: range.end };
}

/** Planned risk, reward, and reward/risk. `risk <= 0` leaves `rewardRisk` null. */
export function rewardRisk(
  entry: number,
  stop: number,
  target: number,
): { risk: number; reward: number; rewardRisk: number | null } {
  assertFinite(entry, "rewardRisk");
  assertFinite(stop, "rewardRisk");
  assertFinite(target, "rewardRisk");
  const risk = Math.abs(entry - stop);
  const reward = Math.abs(target - entry);
  return {
    risk,
    reward,
    rewardRisk: risk <= 0 ? null : reward / risk,
  };
}

function touchesEntry(
  sample: { high: number; low: number },
  direction: SetupDirection,
  entry: number,
): boolean {
  return direction === "up" ? sample.high >= entry : sample.low <= entry;
}

function touchesStop(
  sample: { high: number; low: number },
  direction: SetupDirection,
  stop: number,
): boolean {
  return direction === "up" ? sample.low <= stop : sample.high >= stop;
}

function touchesTarget(
  sample: { high: number; low: number },
  direction: SetupDirection,
  target: number,
): boolean {
  return direction === "up" ? sample.high >= target : sample.low <= target;
}

type BarWalk =
  | { kind: "none" }
  | { kind: "unfilled" }
  | { kind: "open"; maxFavorable: number }
  | { kind: "exit"; status: "win" | "loss"; maxFavorable: number };

/**
 * One bar, in sample order.
 * Stop on an earlier sample than entry is unfilled.
 * Entry and stop in the same sample fill, then stop out.
 * After a fill, stop is checked before target in that same sample.
 */
function walkBar(
  bar: Bar,
  direction: SetupDirection,
  entry: number,
  stop: number,
  target: number,
  filled: boolean,
  maxFavorable: number,
): BarWalk {
  let isFilled = filled;
  let favorable = maxFavorable;
  for (const sample of samplesForBar(bar)) {
    const entryHit = touchesEntry(sample, direction, entry);
    const stopHit = touchesStop(sample, direction, stop);
    const targetHit = touchesTarget(sample, direction, target);
    if (!isFilled) {
      if (stopHit && !entryHit) return { kind: "unfilled" };
      if (!entryHit) continue;
      isFilled = true;
    }
    const next = direction === "up" ? sample.high - entry : entry - sample.low;
    if (next > favorable) favorable = next;
    if (stopHit) return { kind: "exit", status: "loss", maxFavorable: favorable };
    if (targetHit) return { kind: "exit", status: "win", maxFavorable: favorable };
  }
  if (!isFilled) return { kind: "none" };
  return { kind: "open", maxFavorable: favorable };
}

export type TradeResult = {
  outcome: SetupOutcome;
  /** Favorable price travel from entry over the outcome window; 0 when unfilled. */
  maxFavorable: number;
  /** Exit bar time when filled (stop/target/open end). Omitted when unfilled. */
  exitTime?: TimeString;
  revisions: readonly TradeLevelMark[];
  sizeMarks: readonly TradeSizeMark[];
  workingOrders: readonly WorkingOrder[];
  activeStop: number;
  activeTarget: number;
  remainingSize: number;
};

/**
 * `pending` means the window ended before a fill and the stop was not hit.
 * `resolveTradeResult` still reports that case as `unfilled`.
 */
export type TradeScanStatus = "pending" | "unfilled" | "open" | "win" | "loss";

export type TradeScan = {
  status: TradeScanStatus;
  maxFavorable: number;
  exitTime?: TimeString;
  revisions: readonly TradeLevelMark[];
  sizeMarks: readonly TradeSizeMark[];
  workingOrders: readonly WorkingOrder[];
  activeStop: number;
  activeTarget: number;
  remainingSize: number;
};

const FLAT_SIZE = 1e-9;

/** Exit that flattened a win or loss. Open and unfilled trades return nothing. */
export function tradeExitFromResult(result: TradeResult): TradeExit | undefined {
  if (result.outcome !== "win" && result.outcome !== "loss") return undefined;
  const flattening = [...result.sizeMarks].reverse().find(
    (mark) => mark.kind === "exit" && mark.remaining <= FLAT_SIZE,
  );
  if (flattening) return { time: flattening.time, price: flattening.price };
  if (result.exitTime === undefined) return undefined;
  return {
    time: result.exitTime,
    price: result.outcome === "win" ? result.activeTarget : result.activeStop,
  };
}

type PositionBook = {
  stop: number;
  target: number;
  size: number;
  averageEntry: number;
  /** Cost of the original fill plus later adds. */
  entryNotional: number;
  revisions: TradeLevelMark[];
  sizeMarks: TradeSizeMark[];
  working: WorkingOrder[];
  exitNotional: number;
  exitSize: number;
};

/**
 * Fill scan from the entry bar itself.
 * A window that ends before price touches entry or stop is `pending`.
 * A sample that reaches the stop before any sample reaches the entry is `unfilled`.
 * With a manager, each closed bar that is filled and still has size is judged once.
 */
export function scanTrade(
  bars: readonly Bar[],
  prices: ResolveOutcomePrices,
): TradeScan {
  if (!Array.isArray(bars)) {
    throw new TypeError("resolveOutcome: bars must be an array");
  }
  assertDirection(prices.direction);
  assertFinite(prices.entry, "resolveOutcome");
  assertFinite(prices.stop, "resolveOutcome");
  assertFinite(prices.target, "resolveOutcome");

  const { direction, entry, stop, target, entryTime } = prices;
  if (direction === "up" && !(stop < entry)) {
    throw new TypeError("resolveOutcome: up stop must be below entry");
  }
  if (direction === "down" && !(stop > entry)) {
    throw new TypeError("resolveOutcome: down stop must be above entry");
  }

  const entryIndex = bars.findIndex((bar) => toTimeString(bar.time) === entryTime);
  if (entryIndex < 0) {
    throw new Error("resolveOutcome: entryTime is not in bars");
  }

  if (prices.manager === undefined) {
    return scanPlanned(bars, prices, entryIndex);
  }
  return scanManaged(bars, prices, entryIndex);
}

function scanPlanned(
  bars: readonly Bar[],
  prices: ResolveOutcomePrices,
  entryIndex: number,
): TradeScan {
  const { direction, entry, stop, target } = prices;
  let filled = false;
  let maxFavorable = 0;
  for (let index = entryIndex; index < bars.length; index += 1) {
    const bar = bars[index]!;
    const step = walkBar(bar, direction, entry, stop, target, filled, maxFavorable);
    if (step.kind === "none") continue;
    if (step.kind === "unfilled") return plainScan("unfilled", 0, undefined, stop, target);
    filled = true;
    maxFavorable = step.maxFavorable;
    if (step.kind === "exit") {
      return plainScan(step.status, maxFavorable, toTimeString(bar.time), stop, target);
    }
  }
  if (!filled) return plainScan("pending", 0, undefined, stop, target);
  const last = bars[bars.length - 1]!;
  return plainScan("open", maxFavorable, toTimeString(last.time), stop, target);
}

function scanManaged(
  bars: readonly Bar[],
  prices: ResolveOutcomePrices,
  entryIndex: number,
): TradeScan {
  const { direction, entry, stop, target } = prices;
  const manager = prices.manager!;
  const book: PositionBook = {
    stop,
    target,
    size: 1,
    averageEntry: entry,
    entryNotional: entry,
    revisions: [],
    sizeMarks: [],
    working: [],
    exitNotional: 0,
    exitSize: 0,
  };
  let maxFavorable = 0;
  let pending: { stop?: number; target?: number } | undefined;
  let filled = false;
  let fillIndex = entryIndex;
  let fillTime = prices.entryTime;

  for (let index = entryIndex; index < bars.length; index += 1) {
    const bar = bars[index]!;
    const time = toTimeString(bar.time);
    if (pending !== undefined) {
      applyAdjust(book, direction, time, pending);
      pending = undefined;
    }
    if (filled) fillWorking(book, bar, time);
    const step = walkBar(
      bar,
      direction,
      entry,
      filled ? book.stop : stop,
      filled ? book.target : target,
      filled,
      maxFavorable,
    );
    if (step.kind === "unfilled") return plainScan("unfilled", 0, undefined, stop, target);
    if (step.kind === "none") continue;
    if (!filled) {
      filled = true;
      fillIndex = index;
      fillTime = time;
    }
    maxFavorable = step.maxFavorable;
    if (step.kind === "exit") {
      if (book.size > FLAT_SIZE) {
        fillExit(book, time, step.status === "win" ? book.target : book.stop, book.size);
      }
      return managedScan(managedOutcome(direction, book), maxFavorable, time, book);
    }
    if (book.size <= FLAT_SIZE) {
      return managedScan(managedOutcome(direction, book), maxFavorable, time, book);
    }
    const actions = manager({
      direction,
      position: prices.position ?? {
        basis: "managed",
        signalTime: prices.entryTime,
        signalPrice: entry,
        range: { start: prices.entryTime },
      },
      entry,
      averageEntry: book.averageEntry,
      size: book.size,
      stop: book.stop,
      target: book.target,
      initialStop: stop,
      initialTarget: target,
      entryTime: prices.entryTime,
      fillTime,
      barsThroughClose: bars.slice(0, index + 1),
      barsBeforeEntry: bars.slice(0, entryIndex),
      barsFromEntry: bars.slice(entryIndex, index + 1),
      bar,
      context: prices.context,
    }) ?? [];
    pending = applyAdvice(book, bar, time, actions);
    fillWorking(book, bar, time);
    if (book.size <= FLAT_SIZE) {
      return managedScan(managedOutcome(direction, book), maxFavorable, time, book);
    }
  }
  const last = bars[bars.length - 1]!;
  return managedScan("open", maxFavorable, toTimeString(last.time), book);
}

function applyAdjust(
  book: PositionBook,
  direction: SetupDirection,
  time: TimeString,
  adjust: { stop?: number; target?: number },
): void {
  let changed = false;
  if (adjust.stop !== undefined && isTighter(direction, book.stop, adjust.stop)) {
    book.stop = adjust.stop;
    changed = true;
  }
  if (adjust.target !== undefined && Number.isFinite(adjust.target) && adjust.target !== book.target) {
    book.target = adjust.target;
    changed = true;
  }
  if (changed) book.revisions.push({ time, stop: book.stop, target: book.target });
}

function applyAdvice(
  book: PositionBook,
  bar: Bar,
  time: TimeString,
  actions: readonly TradeAction[],
): { stop?: number; target?: number } | undefined {
  let pending: { stop?: number; target?: number } | undefined;
  const sizeAtCall = book.size;
  for (const action of actions) {
    if (book.size <= FLAT_SIZE && action.kind !== "adjust") continue;
    if (action.kind === "adjust") {
      pending = {
        stop: action.stop ?? pending?.stop,
        target: action.target ?? pending?.target,
      };
      continue;
    }
    if (action.kind === "exit") {
      const size = action.fraction * sizeAtCall;
      if (action.price === bar.close) fillExit(book, time, action.price, size);
      else book.working.push({ kind: "exit", price: action.price, size, placedAt: time });
      continue;
    }
    if (action.price === bar.close) fillAdd(book, time, action.price, action.size);
    else book.working.push({ kind: "add", price: action.price, size: action.size, placedAt: time });
  }
  return pending;
}

function fillWorking(book: PositionBook, bar: Bar, time: TimeString): void {
  const resting: WorkingOrder[] = [];
  for (const order of book.working) {
    if (bar.low <= order.price && order.price <= bar.high) {
      if (order.kind === "exit") fillExit(book, time, order.price, order.size);
      else fillAdd(book, time, order.price, order.size);
      continue;
    }
    resting.push(order);
  }
  book.working = resting;
}

function fillExit(book: PositionBook, time: TimeString, price: number, size: number): void {
  const filled = Math.min(Math.max(size, 0), book.size);
  if (!(filled > FLAT_SIZE) || !Number.isFinite(price)) return;
  book.size -= filled;
  book.exitNotional += price * filled;
  book.exitSize += filled;
  book.sizeMarks.push({
    time,
    kind: "exit",
    price,
    size: filled,
    remaining: book.size,
    averageEntry: book.averageEntry,
  });
}

function fillAdd(book: PositionBook, time: TimeString, price: number, size: number): void {
  if (!(size > 0) || !Number.isFinite(price)) return;
  const next = book.size + size;
  book.averageEntry = book.size > FLAT_SIZE
    ? (book.averageEntry * book.size + price * size) / next
    : price;
  book.entryNotional += price * size;
  book.size = next;
  book.sizeMarks.push({
    time,
    kind: "add",
    price,
    size,
    remaining: book.size,
    averageEntry: book.averageEntry,
  });
}

/** Closed-trade cash PnL. Long is proceeds minus cost; short is the reverse. */
function positionPnl(direction: SetupDirection, entryNotional: number, exitNotional: number): number {
  return direction === "up" ? exitNotional - entryNotional : entryNotional - exitNotional;
}

function managedOutcome(direction: SetupDirection, book: PositionBook): "win" | "loss" {
  return positionPnl(direction, book.entryNotional, book.exitNotional) > 0 ? "win" : "loss";
}

function isTighter(direction: SetupDirection, current: number, next: number): boolean {
  if (!Number.isFinite(next)) return false;
  return direction === "up" ? next > current : next < current;
}

function plainScan(
  status: TradeScanStatus,
  maxFavorable: number,
  exitTime: TimeString | undefined,
  stop: number,
  target: number,
): TradeScan {
  return {
    status,
    maxFavorable,
    exitTime,
    revisions: [],
    sizeMarks: [],
    workingOrders: [],
    activeStop: stop,
    activeTarget: target,
    remainingSize: status === "open" ? 1 : 0,
  };
}

function managedScan(
  status: TradeScanStatus,
  maxFavorable: number,
  exitTime: TimeString,
  book: PositionBook,
): TradeScan {
  return {
    status,
    maxFavorable,
    exitTime,
    revisions: book.revisions,
    sizeMarks: book.sizeMarks,
    workingOrders: book.working,
    activeStop: book.stop,
    activeTarget: book.target,
    remainingSize: book.size <= FLAT_SIZE ? 0 : book.size,
  };
}

/**
 * Outcome plus max favorable excursion after fill, in one scan.
 * Scans from the bar after `entryTime`. Missing `entryTime` throws.
 * A still-working order at the end of `bars` is `unfilled`.
 */
export function resolveTradeResult(
  bars: readonly Bar[],
  prices: ResolveOutcomePrices,
): TradeResult {
  const scan = scanTrade(bars, prices);
  return {
    outcome: scan.status === "pending" ? "unfilled" : scan.status,
    maxFavorable: scan.maxFavorable,
    exitTime: scan.exitTime,
    revisions: scan.revisions,
    sizeMarks: scan.sizeMarks,
    workingOrders: scan.workingOrders,
    activeStop: scan.activeStop,
    activeTarget: scan.activeTarget,
    remainingSize: scan.remainingSize,
  };
}

/**
 * Whether the trade hits target or stop after `entryTime`.
 * Scans from the bar after `entryTime`. Missing `entryTime` throws.
 */
export function resolveOutcome(bars: readonly Bar[], prices: ResolveOutcomePrices): SetupOutcome {
  return resolveTradeResult(bars, prices).outcome;
}

function emptyStats(): SetupStats {
  return {
    count: 0,
    filled: 0,
    wins: 0,
    losses: 0,
    open: 0,
    unfilled: 0,
    winRate: null,
    avgRewardRisk: null,
  };
}

function finalizeStats(stats: SetupStats, rrSum: number, rrCount: number): SetupStats {
  const decided = stats.wins + stats.losses;
  return {
    ...stats,
    filled: stats.wins + stats.losses + stats.open,
    winRate: decided === 0 ? null : stats.wins / decided,
    avgRewardRisk: rrCount === 0 ? null : rrSum / rrCount,
  };
}

function accumulate(
  trades: readonly SetupTrade[],
): { stats: SetupStats; rrSum: number; rrCount: number } {
  const stats = emptyStats();
  let rrSum = 0;
  let rrCount = 0;
  for (const trade of trades) {
    stats.count += 1;
    if (trade.outcome === "win") stats.wins += 1;
    else if (trade.outcome === "loss") stats.losses += 1;
    else if (trade.outcome === "open") stats.open += 1;
    else stats.unfilled += 1;

    if (
      (trade.outcome === "win" || trade.outcome === "loss") &&
      trade.rewardRisk !== null &&
      Number.isFinite(trade.rewardRisk)
    ) {
      rrSum += trade.rewardRisk;
      rrCount += 1;
    }
  }
  return { stats: finalizeStats(stats, rrSum, rrCount), rrSum, rrCount };
}

/** Overall and per-`basis` win-rate stats. `unfilled` and `open` stay out of the win-rate denominator. */
export function summarizeTrades(trades: readonly SetupTrade[]): {
  stats: SetupStats;
  byBasis: Record<string, SetupStats>;
} {
  if (!Array.isArray(trades)) {
    throw new TypeError("summarizeTrades: trades must be an array");
  }

  const { stats } = accumulate(trades);
  const byBasis: Record<string, SetupStats> = {};
  const groups = new Map<string, SetupTrade[]>();
  for (const trade of trades) {
    const list = groups.get(trade.basis);
    if (list) list.push(trade);
    else groups.set(trade.basis, [trade]);
  }
  for (const [basis, group] of groups) {
    byBasis[basis] = accumulate(group).stats;
  }
  return { stats, byBasis };
}

export type ScoreTradeStats = {
  count: number;
  filled: number;
  wins: number;
  losses: number;
  open: number;
  unfilled: number;
  /** `wins / (wins + losses)`. Null when nothing is decided. */
  winRate: number | null;
  /**
   * Mean realized R of winners divided by the mean absolute realized R of losers.
   * Null when either side is missing.
   */
  avgPayoffRatio: number | null;
  /**
   * Mean realized R of decided trades. Null when none have a finite R.
   * A closed trade with exit marks uses cash PnL / initial risk. Otherwise a win
   * uses planned `rewardRisk` and a loss uses `-1`.
   */
  expectancy: number | null;
};

/** Win rate, payoff ratio, and expectancy. Does not change `summarizeTrades`. */
export function scoreTradeStats(trades: readonly SetupTrade[]): ScoreTradeStats {
  if (!Array.isArray(trades)) {
    throw new TypeError("scoreTradeStats: trades must be an array");
  }
  let wins = 0;
  let losses = 0;
  let open = 0;
  let unfilled = 0;
  let winRrSum = 0;
  let winRrCount = 0;
  let lossRrSum = 0;
  let lossRrCount = 0;
  let realized = 0;
  let realizedCount = 0;
  for (const trade of trades) {
    if (trade.outcome === "win" || trade.outcome === "loss") {
      if (trade.outcome === "win") wins += 1;
      else losses += 1;
      const r = realizedR(trade);
      if (r === null) continue;
      realized += r;
      realizedCount += 1;
      if (trade.outcome === "win") {
        winRrSum += r;
        winRrCount += 1;
      } else {
        lossRrSum += Math.abs(r);
        lossRrCount += 1;
      }
    } else if (trade.outcome === "open") {
      open += 1;
    } else {
      unfilled += 1;
    }
  }
  const decided = wins + losses;
  const payoff = winRrCount === 0 || lossRrCount === 0
    ? null
    : (winRrSum / winRrCount) / (lossRrSum / lossRrCount);
  return {
    count: trades.length,
    filled: wins + losses + open,
    wins,
    losses,
    open,
    unfilled,
    winRate: decided === 0 ? null : wins / decided,
    avgPayoffRatio: payoff,
    expectancy: realizedCount === 0 ? null : realized / realizedCount,
  };
}

/**
 * Cash PnL of a closed trade. Exit marks use fill prices.
 * Without them, a win uses planned `reward` and a loss uses `-risk`.
 * Open and unfilled trades return null.
 */
export function tradeCashPnl(trade: SetupTrade): number | null {
  if (trade.outcome !== "win" && trade.outcome !== "loss") return null;
  if (trade.sizeMarks.some((mark) => mark.kind === "exit")) return markedCashPnl(trade);
  if (trade.outcome === "win") {
    return trade.rewardRisk !== null && Number.isFinite(trade.rewardRisk) ? trade.reward : null;
  }
  return Number.isFinite(trade.risk) ? -trade.risk : null;
}

/**
 * Realized R of a closed trade. Exit marks use cash PnL / initial risk.
 * Without them, a win uses planned `rewardRisk` and a loss uses `-1`.
 */
function realizedR(trade: SetupTrade): number | null {
  const exited = trade.sizeMarks.some((mark) => mark.kind === "exit");
  if (!exited) {
    if (trade.outcome === "win") {
      return trade.rewardRisk !== null && Number.isFinite(trade.rewardRisk) ? trade.rewardRisk : null;
    }
    if (trade.outcome === "loss") return -1;
    return null;
  }
  const pnl = markedCashPnl(trade);
  if (pnl === null || !(trade.risk > 0)) return null;
  return pnl / trade.risk;
}

function markedCashPnl(trade: SetupTrade): number | null {
  let entryNotional = trade.entry;
  let exitNotional = 0;
  let exitSize = 0;
  for (const mark of trade.sizeMarks) {
    if (!Number.isFinite(mark.price) || !Number.isFinite(mark.size)) return null;
    if (mark.kind === "add") entryNotional += mark.price * mark.size;
    else {
      exitNotional += mark.price * mark.size;
      exitSize += mark.size;
    }
  }
  if (!(exitSize > 0)) return null;
  return positionPnl(trade.direction, entryNotional, exitNotional);
}
