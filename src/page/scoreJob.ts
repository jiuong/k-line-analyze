import type { Bar, FetchBarsParams, TimeFrame } from "../types/bars.js";
import { isTimeFrame, timeframeSeconds } from "../types/bars.js";
import { loadBars } from "../data/loadBars.js";
import { scoreEntrySetups, type PatternOverlap, type ScoreReport } from "../strategy/scoreEntrySetups.js";
import {
  isScoreFunctionId,
  isScoreJudgeId,
  scoreFunctionById,
  type ScoreFunctionId,
  type ScoreJudgeId,
} from "../strategy/scoreCatalog.js";
import { isTakeProfitName, type TakeProfitName } from "../utils/takeProfit.js";

/** Bars loaded before `from` so the classifier can see structure. */
export const SCORE_WARMUP_BARS = 300;

export type ScoreRange = {
  from: number;
  to?: number;
};

export type ScoreJobFunction = {
  id: ScoreFunctionId;
  target?: TakeProfitName;
  /** Second entry only. Omit to keep the nine default judges. */
  judges?: ScoreJudgeId[];
  /** Second entry only. Omit for the second with-trend break. */
  entryCount?: number;
};

export type ScoreJobRequest = {
  symbols: string[];
  timeframes: TimeFrame[];
  ranges: ScoreRange[];
  functions: ScoreJobFunction[];
  overlap: PatternOverlap;
};

export type ScoreRow = {
  symbol: string;
  timeframe: TimeFrame;
  from: number;
  to: number | null;
  functionId: ScoreFunctionId;
  functionLabel: string;
  count: number;
  wins: number;
  losses: number;
  open: number;
  unfilled: number;
  winRate: number | null;
  avgPayoffRatio: number | null;
  expectancy: number | null;
  error?: string;
};

export type ScoreLoader = (params: FetchBarsParams) => Promise<readonly Bar[]>;

export type ScoreRunner = (
  bars: readonly Bar[],
  options: {
    from: number;
    to?: number;
    functionId: ScoreFunctionId;
    target?: TakeProfitName;
    overlap: PatternOverlap;
    judges?: readonly ScoreJudgeId[];
    entryCount?: number;
  },
) => ScoreReport;

/** Validate a score job body. Throws `TypeError` on a bad field. */
export function parseScoreRequest(body: unknown): ScoreJobRequest {
  const record = asObject(body, "body");
  return {
    symbols: parseSymbols(record.symbols),
    timeframes: parseTimeframes(record.timeframes),
    ranges: parseRanges(record.ranges),
    functions: parseFunctions(record.functions),
    overlap: parseOverlap(record.overlap),
  };
}

/** How many result rows this request will produce if every cell finishes. */
export function scoreJobTotal(request: ScoreJobRequest): number {
  return request.symbols.length
    * request.timeframes.length
    * request.ranges.length
    * request.functions.length;
}

/**
 * One row per symbol, timeframe, range, and function.
 * A thrown cell is yielded, then the error is rethrown so later cells do not run.
 * An empty load stays on its row and the job continues.
 */
export async function* iterateScoreRows(
  request: ScoreJobRequest,
  deps: { load?: ScoreLoader; score?: ScoreRunner } = {},
): AsyncGenerator<ScoreRow> {
  const load = deps.load ?? ((params) => loadBars(params));
  const score = deps.score ?? ((bars, options) => scoreEntrySetups(bars, options));
  for (const symbol of request.symbols) {
    for (const timeframe of request.timeframes) {
      for (const range of request.ranges) {
        for (const fn of request.functions) {
          try {
            yield await scoreCell(symbol, timeframe, range, fn, request.overlap, load, score);
          } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            yield {
              symbol,
              timeframe,
              from: range.from,
              to: range.to ?? null,
              functionId: fn.id,
              functionLabel: scoreFunctionById(fn.id).label,
              ...emptyMetrics(),
              error: message,
            };
            throw err;
          }
        }
      }
    }
  }
}

async function scoreCell(
  symbol: string,
  timeframe: TimeFrame,
  range: ScoreRange,
  fn: ScoreJobFunction,
  overlap: PatternOverlap,
  load: ScoreLoader,
  score: ScoreRunner,
): Promise<ScoreRow> {
  const label = scoreFunctionById(fn.id).label;
  const base = {
    symbol,
    timeframe,
    from: range.from,
    to: range.to ?? null,
    functionId: fn.id,
    functionLabel: label,
  };
  const warmup = SCORE_WARMUP_BARS * timeframeSeconds(timeframe);
  const bars = await load({
    symbol,
    timeframe,
    from: Math.max(0, range.from - warmup),
    ...(range.to !== undefined ? { to: range.to } : {}),
  });
  if (bars.length === 0) {
    return { ...base, ...emptyMetrics(), error: "no bars" };
  }
  const report = score(bars, {
    from: range.from,
    to: range.to,
    functionId: fn.id,
    target: fn.target,
    overlap,
    ...(fn.judges !== undefined ? { judges: fn.judges } : {}),
    ...(fn.entryCount !== undefined ? { entryCount: fn.entryCount } : {}),
  });
  return {
    ...base,
    count: report.stats.count,
    wins: report.stats.wins,
    losses: report.stats.losses,
    open: report.stats.open,
    unfilled: report.stats.unfilled,
    winRate: report.stats.winRate,
    avgPayoffRatio: report.stats.avgPayoffRatio,
    expectancy: report.stats.expectancy,
  };
}

function emptyMetrics(): Pick<
  ScoreRow,
  "count" | "wins" | "losses" | "open" | "unfilled" | "winRate" | "avgPayoffRatio" | "expectancy"
> {
  return {
    count: 0,
    wins: 0,
    losses: 0,
    open: 0,
    unfilled: 0,
    winRate: null,
    avgPayoffRatio: null,
    expectancy: null,
  };
}

function parseSymbols(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new TypeError("score: symbols must be a non-empty array");
  }
  return value.map((item) => {
    if (typeof item !== "string" || item.trim() === "") {
      throw new TypeError("score: each symbol must be a non-empty string");
    }
    return item.trim();
  });
}

function parseTimeframes(value: unknown): TimeFrame[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new TypeError("score: timeframes must be a non-empty array");
  }
  return value.map((item) => {
    if (typeof item !== "string" || !isTimeFrame(item)) {
      throw new TypeError("score: timeframe is invalid");
    }
    return item;
  });
}

function parseRanges(value: unknown): ScoreRange[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new TypeError("score: ranges must be a non-empty array");
  }
  return value.map((item) => {
    const range = asObject(item, "range");
    const from = finite(range.from, "range.from");
    if (range.to === undefined || range.to === null) return { from };
    const to = finite(range.to, "range.to");
    if (to < from) throw new TypeError("score: range to is before from");
    return { from, to };
  });
}

function parseFunctions(value: unknown): ScoreJobFunction[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new TypeError("score: functions must be a non-empty array");
  }
  return value.map((item) => {
    const record = asObject(item, "function");
    if (typeof record.id !== "string" || !isScoreFunctionId(record.id)) {
      throw new TypeError("score: unknown function");
    }
    let target: TakeProfitName | undefined;
    if (record.target !== undefined) {
      if (typeof record.target !== "string" || !isTakeProfitName(record.target)) {
        throw new TypeError("score: target must be TP1, TP2, or TP3");
      }
      const spec = scoreFunctionById(record.id);
      if (!spec.targets.includes(record.target)) {
        throw new TypeError(`score: ${record.id} has no ${record.target}`);
      }
      target = record.target;
    }
    const judges = parseJudges(record.id, record.judges);
    const entryCount = parseEntryCount(record.id, record.entryCount);
    return {
      id: record.id,
      ...(target !== undefined ? { target } : {}),
      ...(judges !== undefined ? { judges } : {}),
      ...(entryCount !== undefined ? { entryCount } : {}),
    };
  });
}

function parseEntryCount(id: ScoreFunctionId, value: unknown): number | undefined {
  if (value === undefined) return undefined;
  if (id !== "measureSecondEntry") {
    throw new TypeError(`score: ${id} does not take entryCount`);
  }
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw new TypeError("score: entryCount must be an integer >= 1");
  }
  return value;
}

function parseJudges(
  id: ScoreFunctionId,
  value: unknown,
): ScoreJudgeId[] | undefined {
  if (value === undefined) return undefined;
  if (id !== "measureSecondEntry") {
    throw new TypeError(`score: ${id} does not take judges`);
  }
  if (!Array.isArray(value)) {
    throw new TypeError("score: judges must be an array");
  }
  const seen = new Set<string>();
  return value.map((item) => {
    if (typeof item !== "string" || !isScoreJudgeId(item)) {
      throw new TypeError("score: unknown judge");
    }
    if (seen.has(item)) throw new TypeError("score: duplicate judge");
    seen.add(item);
    return item;
  });
}

function parseOverlap(value: unknown): PatternOverlap {
  const record = asObject(value, "overlap");
  return {
    partial: booleanField(record.partial, "overlap.partial"),
    nested: booleanField(record.nested, "overlap.nested"),
    outer: booleanField(record.outer, "overlap.outer"),
  };
}

function asObject(value: unknown, name: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new TypeError(`score: ${name} must be an object`);
  }
  return value as Record<string, unknown>;
}

function finite(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TypeError(`score: ${name} must be a finite number`);
  }
  return value;
}

function booleanField(value: unknown, name: string): boolean {
  if (typeof value !== "boolean") {
    throw new TypeError(`score: ${name} must be a boolean`);
  }
  return value;
}
