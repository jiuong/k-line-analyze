import { breakoutPullbackCandidates } from "../analyze/measureBreakoutPullback.js";
import { classifyBreakoutPullback } from "../analyze/classifyBreakoutPullback.js";
import { doubleTopBottomCandidates } from "../analyze/measureDoubleTopBottom.js";
import { classifyDoubleTopBottom } from "../analyze/classifyDoubleTopBottom.js";
import { failedBreakoutCandidates } from "../analyze/measureFailedBreakout.js";
import { classifyFailedBreakout } from "../analyze/classifyFailedBreakout.js";
import { majorTrendReversalCandidates } from "../analyze/measureMajorTrendReversal.js";
import { classifyMajorTrendReversal } from "../analyze/classifyMajorTrendReversal.js";
import { secondEntryCandidates } from "../analyze/measureSecondEntry.js";
import { resolveSecondEntryJudges } from "./secondEntryJudges.js";
import { classifySecondEntry, type ClassifySecondEntryOptions } from "../analyze/classifySecondEntry.js";
import { wedgeCandidates } from "../analyze/measureWedge.js";
import { classifyWedge } from "../analyze/classifyWedge.js";
import type { Bar } from "../types/bars.js";
import {
  scanTrade,
  scoreTradeStats,
  settleSetup,
  tradePositionFromCandidate,
  type InvalidSignal,
  type ScoreTradeStats,
  type SetupCandidate,
  type SetupTrade,
} from "../utils/setupMeasure.js";
import { buildMarketTape } from "./marketTape.js";
import { attachTradeJudges } from "./tradeManage.js";
import { setupInOrder } from "../utils/setupPrices.js";
import { toUnixSeconds } from "../utils/time.js";
import type { TakeProfitName } from "../utils/takeProfit.js";
import {
  assertScoreTarget,
  type ScoreFunctionId,
  type ScoreJudgeId,
} from "./scoreCatalog.js";

export type PatternOverlap = {
  partial: boolean;
  nested: boolean;
  outer: boolean;
};

export type IntervalRelation = "disjoint" | "partial" | "nested" | "outer";

export type ScoreDetect = (prefix: readonly Bar[]) => readonly SetupCandidate[];

/** One step inside a single judge set. `index` is 1-based and is the item about to run. */
export type ScoreSetProgress =
  | { phase: "detect" }
  | { phase: "filter" | "settle"; index: number; total: number };

export type ScoreEntryOptions = {
  from: string | number;
  to?: string | number;
  functionId: ScoreFunctionId;
  target?: TakeProfitName;
  /** Second entry only. Omit for the nine default judges. `[]` attaches none. */
  judges?: readonly ScoreJudgeId[];
  /** Second entry only. Omit for the second with-trend break. */
  entryCount?: number;
  overlap?: Partial<PatternOverlap>;
  swingSpan?: number;
  /** Price rounding for stop placement / level matching. */
  tickSize?: number;
  /** Level-match tolerance; only the level-based functions accept it. */
  priceTolerance?: number;
  /** Second entry only: span for pullback-window hinge legs (default 1). */
  entrySwingSpan?: number;
  /** Second entry only: span for trend majors (overrides `swingSpan`). */
  majorSwingSpan?: number;
  /** Wedge only. Drop a setup whose planned reward/risk is below this. */
  minRewardRisk?: number;
  /** Failed breakout only. Scale out once price travels this many R. */
  scaleOutAtR?: number;
  /** Failed breakout only. Fraction closed at `scaleOutAtR`. Default 0.5. */
  scaleOutFraction?: number;
  /** Double top/bottom only. Move the stop to entry after this many R. */
  breakevenAtR?: number;
  /** Replaces the classifier. Tests use this to feed entries. */
  detect?: ScoreDetect;
  /** Omitted means no progress events. The page and the score API omit it. */
  onProgress?: (progress: ScoreSetProgress) => void;
};

/** Per-function knobs forwarded to the `measure*` / `classify*` layer. */
export type ScoreMeasureOptions = {
  tickSize?: number;
  priceTolerance?: number;
  entrySwingSpan?: number;
  majorSwingSpan?: number;
  minRewardRisk?: number;
  scaleOutAtR?: number;
  scaleOutFraction?: number;
  breakevenAtR?: number;
};

export type ScoreReport = {
  functionId: ScoreFunctionId;
  trades: SetupTrade[];
  invalid: InvalidSignal[];
  skipped: number;
  stats: ScoreTradeStats;
};

type Span = { start: number; end: number };

type LiveTrade = {
  candidate: SetupCandidate;
  span: Span;
};

const DEFAULT_OVERLAP: PatternOverlap = {
  partial: false,
  nested: false,
  outer: false,
};

/** How `next` sits on `active`. Equal spans count as nested. A shared endpoint counts as partial. */
export function intervalRelation(next: Span, active: Span): IntervalRelation {
  if (next.end < active.start || active.end < next.start) return "disjoint";
  const nextInside = next.start >= active.start && next.end <= active.end;
  if (nextInside) return "nested";
  const activeInside = active.start >= next.start && active.end <= next.end;
  if (activeInside) return "outer";
  return "partial";
}

export function relationAllowed(
  relation: IntervalRelation,
  overlap: PatternOverlap,
): boolean {
  if (relation === "disjoint") return true;
  if (relation === "partial") return overlap.partial;
  if (relation === "nested") return overlap.nested;
  return overlap.outer;
}

/** Classify one closed prefix and return entry candidates. */
export function detectScoreSetups(
  functionId: ScoreFunctionId,
  bars: Bar[],
  target?: TakeProfitName,
  swingSpan?: number,
  judges?: readonly ScoreJudgeId[],
  entryCount?: number,
  measure: ScoreMeasureOptions = {},
): SetupCandidate[] {
  const chosen = assertScoreTarget(functionId, target);
  switch (functionId) {
    case "measureSecondEntry": {
      const majorSwingSpan = measure.majorSwingSpan ?? swingSpan;
      const classify: ClassifySecondEntryOptions = {
        ...(measure.tickSize !== undefined ? { tickSize: measure.tickSize } : {}),
        ...(entryCount !== undefined ? { entryCount } : {}),
        ...(majorSwingSpan !== undefined ? { majorSwingSpan } : {}),
        ...(measure.entrySwingSpan !== undefined
          ? { entrySwingSpan: measure.entrySwingSpan }
          : {}),
      };
      return attachTradeJudges(
        secondEntryCandidates(classifySecondEntry(bars, classify), chosen ?? "TP1"),
        resolveSecondEntryJudges(judges),
      );
    }
    case "measureFailedBreakout":
      return failedBreakoutCandidates(
        classifyFailedBreakout(bars, {
          ...(measure.tickSize !== undefined ? { tickSize: measure.tickSize } : {}),
        }),
        chosen ?? "TP1",
        planOptions(measure),
      );
    case "measureBreakoutPullback":
      return breakoutPullbackCandidates(
        classifyBreakoutPullback(bars, levelClassifyOptions(swingSpan, measure)),
      );
    case "measureWedge":
      return wedgeCandidates(
        classifyWedge(bars, levelClassifyOptions(swingSpan, measure)),
        planOptions(measure),
      );
    case "measureMajorTrendReversal":
      return majorTrendReversalCandidates(
        classifyMajorTrendReversal(bars, levelClassifyOptions(swingSpan, measure)),
      );
    case "measureDoubleTopBottom":
      return doubleTopBottomCandidates(
        classifyDoubleTopBottom(bars, levelClassifyOptions(swingSpan, measure)),
        planOptions(measure),
      );
  }
}

/** `swingSpan` + the level-matching knobs shared by four classifiers. */
function planOptions(measure: ScoreMeasureOptions): ScoreMeasureOptions {
  return {
    ...(measure.minRewardRisk !== undefined ? { minRewardRisk: measure.minRewardRisk } : {}),
    ...(measure.scaleOutAtR !== undefined ? { scaleOutAtR: measure.scaleOutAtR } : {}),
    ...(measure.scaleOutFraction !== undefined
      ? { scaleOutFraction: measure.scaleOutFraction }
      : {}),
    ...(measure.breakevenAtR !== undefined ? { breakevenAtR: measure.breakevenAtR } : {}),
  };
}

function levelClassifyOptions(
  swingSpan: number | undefined,
  measure: ScoreMeasureOptions,
): { swingSpan?: number; tickSize?: number; priceTolerance?: number } {
  return {
    ...(swingSpan !== undefined ? { swingSpan } : {}),
    ...(measure.tickSize !== undefined ? { tickSize: measure.tickSize } : {}),
    ...(measure.priceTolerance !== undefined
      ? { priceTolerance: measure.priceTolerance }
      : {}),
  };
}

/**
 * Classify the bars through `to` once. An entry inside `[from, to]` is kept
 * and settled on that same window. Bars before `from` stay structure only.
 */
export function scoreEntrySetups(
  bars: readonly Bar[],
  options: ScoreEntryOptions,
): ScoreReport {
  assertBars(bars);
  const overlap = resolveOverlap(options.overlap);
  const target = options.detect
    ? options.target
    : assertScoreTarget(options.functionId, options.target);
  const fromUnix = toUnixSeconds(options.from);
  const toUnix = options.to === undefined
    ? bars[bars.length - 1]!.time
    : toUnixSeconds(options.to);
  if (toUnix < fromUnix) {
    throw new TypeError("scoreEntrySetups: to is before from");
  }

  const startIndex = bars.findIndex((bar) => bar.time >= fromUnix);
  const endIndex = lastAtOrBefore(bars, toUnix);
  if (startIndex < 0 || endIndex < startIndex) {
    return emptyReport(options.functionId);
  }

  options.onProgress?.({ phase: "detect" });
  const window = bars.slice(0, endIndex + 1);
  buildMarketTape(window);
  const detect = options.detect ?? ((prefix: readonly Bar[]) =>
    detectScoreSetups(
      options.functionId,
      [...prefix],
      target,
      options.swingSpan,
      options.judges,
      options.entryCount,
      {
        ...(options.tickSize !== undefined ? { tickSize: options.tickSize } : {}),
        ...(options.priceTolerance !== undefined
          ? { priceTolerance: options.priceTolerance }
          : {}),
        ...(options.entrySwingSpan !== undefined
          ? { entrySwingSpan: options.entrySwingSpan }
          : {}),
        ...(options.majorSwingSpan !== undefined
          ? { majorSwingSpan: options.majorSwingSpan }
          : {}),
        ...planOptions(options),
      },
    ));

  const live: LiveTrade[] = [];
  const accepted: SetupCandidate[] = [];
  const invalid: InvalidSignal[] = [];
  const seen = new Set<string>();
  let skipped = 0;
  const ranked: { candidate: SetupCandidate; order: number; entryUnix: number }[] = [];
  const found = detect(window);
  for (let order = 0; order < found.length; order += 1) {
    const candidate = found[order]!;
    const entryUnix = toUnixSeconds(candidate.entryTime);
    if (entryUnix < fromUnix || entryUnix > toUnix) continue;
    ranked.push({ candidate, order, entryUnix });
  }
  ranked.sort((left, right) => left.entryUnix - right.entryUnix || left.order - right.order);

  for (let filterIndex = 0; filterIndex < ranked.length; filterIndex += 1) {
    const item = ranked[filterIndex]!;
    options.onProgress?.({
      phase: "filter",
      index: filterIndex + 1,
      total: ranked.length,
    });
    const entryIndex = lastAtOrBefore(window, item.entryUnix);
    if (entryIndex < 0) continue;
    retainLive(live, window.slice(0, entryIndex + 1));
    const candidate = item.candidate;
    const key = signalKey(candidate);
    if (seen.has(key)) continue;
    seen.add(key);
    if (!setupInOrder(candidate.direction, candidate.entry, candidate.stop, candidate.target)) {
      invalid.push(invalidFrom(candidate));
      continue;
    }
    const span = patternSpan(candidate, item.entryUnix);
    const blocked = live.some(
      (open) => !relationAllowed(intervalRelation(span, open.span), overlap),
    );
    if (blocked) {
      skipped += 1;
      continue;
    }
    live.push({ candidate, span });
    accepted.push(candidate);
  }

  const trades: SetupTrade[] = [];
  for (let settleIndex = 0; settleIndex < accepted.length; settleIndex += 1) {
    const candidate = accepted[settleIndex]!;
    options.onProgress?.({
      phase: "settle",
      index: settleIndex + 1,
      total: accepted.length,
    });
    const settled = settleSetup(window, candidate);
    if ("trade" in settled) trades.push(settled.trade);
    else invalid.push(settled.invalid);
  }

  return {
    functionId: options.functionId,
    trades,
    invalid,
    skipped,
    stats: scoreTradeStats(trades),
  };
}

function retainLive(live: LiveTrade[], prefix: readonly Bar[]): void {
  for (let index = live.length - 1; index >= 0; index -= 1) {
    const item = live[index]!;
    const scan = scanTrade(prefix, {
      direction: item.candidate.direction,
      entry: item.candidate.entry,
      stop: item.candidate.stop,
      target: item.candidate.target,
      entryTime: item.candidate.entryTime,
      manager: item.candidate.manager,
      position: tradePositionFromCandidate(item.candidate),
      context: item.candidate.context,
    });
    if (scan.status !== "pending" && scan.status !== "open") {
      live.splice(index, 1);
    }
  }
}

function patternSpan(candidate: SetupCandidate, entryUnix: number): Span {
  const start = toUnixSeconds(candidate.range.start);
  const end = candidate.range.end === undefined
    ? entryUnix
    : toUnixSeconds(candidate.range.end);
  if (end < start) {
    throw new TypeError("scoreEntrySetups: pattern range end is before start");
  }
  return { start, end };
}

function signalKey(candidate: SetupCandidate): string {
  return `${candidate.basis}|${candidate.direction}|${candidate.entryTime}|${candidate.entry}`;
}

function invalidFrom(candidate: SetupCandidate): InvalidSignal {
  return {
    basis: candidate.basis,
    direction: candidate.direction,
    signalTime: candidate.signalTime,
    signalPrice: candidate.signalPrice,
    entry: candidate.entry,
    stop: candidate.stop,
    target: candidate.target,
    range: { ...candidate.range },
    ...(candidate.targets !== undefined ? { targets: [...candidate.targets] } : {}),
  };
}

function resolveOverlap(overlap: Partial<PatternOverlap> | undefined): PatternOverlap {
  return {
    partial: overlap?.partial ?? DEFAULT_OVERLAP.partial,
    nested: overlap?.nested ?? DEFAULT_OVERLAP.nested,
    outer: overlap?.outer ?? DEFAULT_OVERLAP.outer,
  };
}

function assertBars(bars: readonly Bar[]): void {
  if (!Array.isArray(bars) || bars.length === 0) {
    throw new TypeError("scoreEntrySetups: bars must be a non-empty array");
  }
  for (let index = 1; index < bars.length; index += 1) {
    if (bars[index]!.time < bars[index - 1]!.time) {
      throw new TypeError("scoreEntrySetups: bars must be sorted by time");
    }
  }
}

function lastAtOrBefore(bars: readonly Bar[], toUnix: number): number {
  let found = -1;
  for (let index = 0; index < bars.length; index += 1) {
    if (bars[index]!.time <= toUnix) found = index;
    else break;
  }
  return found;
}

function emptyReport(functionId: ScoreFunctionId): ScoreReport {
  return {
    functionId,
    trades: [],
    invalid: [],
    skipped: 0,
    stats: scoreTradeStats([]),
  };
}
