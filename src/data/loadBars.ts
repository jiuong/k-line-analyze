import { access, readdir } from "node:fs/promises";
import path from "node:path";
import {
  timeframeSeconds,
  type Bar,
  type BarsApiResponse,
  type BarsFixtureFile,
  type BarsMeta,
  type FetchBarsParams,
} from "../types/bars.js";
import { barsCoverQuery } from "./barsCoverage.js";
import {
  barsStorePath,
  DEFAULT_BARS_STORE_ROOT,
  writeBarsFixture,
  type WriteBarsFixtureOptions,
} from "./barsStore.js";
import {
  barsFixturePrefix,
  fetchBarsWithMeta,
  type FetchBarsOptions,
} from "./fetchBars.js";
import { loadBarsFixtureFile } from "./loadBarsFixture.js";

export type LoadBarsOptions = FetchBarsOptions &
  WriteBarsFixtureOptions & {
    /** When true, skip local hit and always call MT5 (then write-back on success). */
    refresh?: boolean;
  };

export type LoadBarsResult = BarsApiResponse & {
  /** Where bars came from for this call */
  source: "local" | "mt5";
  pulledAt?: string;
};

/** MT5 default when `to` is sent without `from`: last 100 bars through now. */
const TO_ONLY_LOOKBACK_BARS = 100;

async function tryReadLocal(
  filePath: string,
): Promise<BarsFixtureFile | null> {
  try {
    await access(filePath);
  } catch {
    return null;
  }
  try {
    return await loadBarsFixtureFile(filePath);
  } catch (err) {
    if (isUnusableFixture(err)) return null;
    throw err;
  }
}

function isUnusableFixture(err: unknown): boolean {
  return err instanceof Error && /bars fixture/i.test(err.message);
}

const inflight = new Map<string, Promise<LoadBarsResult>>();
const fetchIds = new WeakMap<object, number>();
let fetchSeq = 0;

function flightKey(params: FetchBarsParams, options: LoadBarsOptions): string {
  const query = rangeQueryForLoad(params);
  return JSON.stringify({
    symbol: query.symbol,
    timeframe: query.timeframe,
    from: query.from ?? null,
    to: query.to ?? null,
    count: query.count ?? null,
    refresh: options.refresh === true,
    storeRoot: path.resolve(options.storeRoot ?? DEFAULT_BARS_STORE_ROOT),
    baseUrl: options.baseUrl ?? "",
    timeoutMs: options.timeoutMs ?? null,
    fetch: fetchImplId(options.fetchImpl),
  });
}

function fetchImplId(fetchImpl: LoadBarsOptions["fetchImpl"]): number {
  if (fetchImpl === undefined) return 0;
  const known = fetchIds.get(fetchImpl);
  if (known !== undefined) return known;
  fetchSeq += 1;
  fetchIds.set(fetchImpl, fetchSeq);
  return fetchSeq;
}

/**
 * `to` without `from` is ignored by MT5 (default last-100 through now).
 * A lookback `from` makes that call a range ending at `to`.
 * Count mode is unchanged.
 */
export function rangeQueryForLoad(params: FetchBarsParams): FetchBarsParams {
  if (
    params.to === undefined ||
    params.from !== undefined ||
    params.count !== undefined
  ) {
    return params;
  }
  return {
    ...params,
    from: params.to - TO_ONLY_LOOKBACK_BARS * timeframeSeconds(params.timeframe),
  };
}

/** Drop bars outside `[from, to]`. Count mode returns the series unchanged. */
export function clipBarsToQuery(
  bars: readonly Bar[],
  params: FetchBarsParams,
): Bar[] {
  if (
    params.count !== undefined ||
    (params.from === undefined && params.to === undefined)
  ) {
    return [...bars];
  }
  return bars.filter((bar) => {
    if (params.from !== undefined && bar.time < params.from) return false;
    if (params.to !== undefined && bar.time > params.to) return false;
    return true;
  });
}

function windowedResult(
  data: readonly Bar[],
  meta: BarsMeta,
  source: LoadBarsResult["source"],
  pulledAt: string | undefined,
  query: FetchBarsParams,
): LoadBarsResult {
  const clipped = clipBarsToQuery(data, query);
  return {
    data: clipped,
    meta:
      query.count !== undefined ? meta : { ...meta, count: clipped.length },
    pulledAt,
    source,
  };
}

/**
 * Read-through bars loader: prefer the exact local file when it covers the query;
 * otherwise fetch MT5 and write-back the clipped window. On MT5 failure, return
 * covering local data when available. A range query may join every file of the
 * same symbol and timeframe. Range results keep `from <= time <= to`. Count mode
 * is not clipped and does not borrow another file.
 * An unreadable fixture is a miss. Identical in-flight calls share one fetch and one write.
 */
export function loadBarsWithMeta(
  params: FetchBarsParams,
  options: LoadBarsOptions = {},
): Promise<LoadBarsResult> {
  const key = flightKey(params, options);
  const existing = inflight.get(key);
  if (existing) return existing;
  const flight = loadBarsOnce(params, options).finally(() => {
    if (inflight.get(key) === flight) inflight.delete(key);
  });
  inflight.set(key, flight);
  return flight;
}

async function loadBarsOnce(
  params: FetchBarsParams,
  options: LoadBarsOptions,
): Promise<LoadBarsResult> {
  const query = rangeQueryForLoad(params);
  const filePath = barsStorePath(query, options.storeRoot);
  const local = await tryReadLocal(filePath);
  const localCovers =
    local !== null && barsCoverQuery(local.data, query);

  if (!options.refresh && localCovers && local) {
    return windowedResult(
      local.data,
      { ...local.meta, source: local.meta.source ?? "local" },
      "local",
      local.pulledAt,
      query,
    );
  }

  try {
    const remote = await fetchBarsWithMeta(query, {
      baseUrl: options.baseUrl,
      fetchImpl: options.fetchImpl,
      timeoutMs: options.timeoutMs,
    });
    const clipped = clipBarsToQuery(remote.data, query);
    const writtenPath = await writeBarsFixture(
      query,
      {
        data: clipped,
        meta:
          query.count !== undefined
            ? remote.meta
            : { ...remote.meta, count: clipped.length },
      },
      { storeRoot: options.storeRoot },
    );
    const saved = await loadBarsFixtureFile(writtenPath);
    return windowedResult(
      saved.data,
      { ...saved.meta, persisted: true },
      "mt5",
      saved.pulledAt,
      query,
    );
  } catch (err) {
    const fallback = localCovers && local
      ? local
      : await findCoveringSibling(query, options.storeRoot);
    if (fallback) {
      return windowedResult(
        fallback.data,
        {
          ...fallback.meta,
          source: "local",
          degraded: true,
          mt5_error: err instanceof Error ? err.message : String(err),
        },
        "local",
        fallback.pulledAt,
        query,
      );
    }
    throw err;
  }
}

/**
 * Range queries only. Join every fixture of this symbol and timeframe.
 * A newer pull wins on the same open time; equal pull times let the shorter
 * file win. Returns null when the joined series still misses an endpoint.
 */
async function findCoveringSibling(
  query: FetchBarsParams,
  storeRoot: string | undefined,
): Promise<BarsFixtureFile | null> {
  if (query.count !== undefined || query.from === undefined) return null;
  const root = storeRoot === undefined
    ? path.resolve(process.cwd(), DEFAULT_BARS_STORE_ROOT)
    : path.isAbsolute(storeRoot)
      ? storeRoot
      : path.resolve(process.cwd(), storeRoot);
  let names: string[];
  try {
    names = await readdir(root);
  } catch {
    return null;
  }
  const prefix = barsFixturePrefix(query.symbol, query.timeframe);
  const pieces: { file: BarsFixtureFile; span: number }[] = [];
  for (const name of names) {
    if (!name.endsWith(".json") || !name.startsWith(prefix)) continue;
    let file: BarsFixtureFile | null;
    try {
      file = await tryReadLocal(path.join(root, name));
    } catch {
      continue;
    }
    if (!file || file.data.length === 0) continue;
    pieces.push({ file, span: barSpan(file.data) });
  }
  if (pieces.length === 0) return null;
  pieces.sort((left, right) => {
    const leftAt = left.file.pulledAt ?? "";
    const rightAt = right.file.pulledAt ?? "";
    if (leftAt !== rightAt) return leftAt < rightAt ? -1 : 1;
    return right.span - left.span;
  });
  const byTime = new Map<number, Bar>();
  for (const piece of pieces) {
    for (const bar of piece.file.data) byTime.set(bar.time, bar);
  }
  const data = [...byTime.values()].sort((left, right) => left.time - right.time);
  if (!barsCoverQuery(data, query)) return null;
  const latest = pieces[pieces.length - 1]!.file;
  return {
    data,
    meta: { ...latest.meta, count: data.length, source: "local" },
    ...(latest.pulledAt !== undefined ? { pulledAt: latest.pulledAt } : {}),
  };
}

function barSpan(bars: readonly Bar[]): number {
  let min = bars[0]?.time ?? 0;
  let max = min;
  for (const bar of bars) {
    if (bar.time < min) min = bar.time;
    if (bar.time > max) max = bar.time;
  }
  return max - min;
}

export async function loadBars(
  params: FetchBarsParams,
  options: LoadBarsOptions = {},
): Promise<Bar[]> {
  const { data } = await loadBarsWithMeta(params, options);
  return data;
}
