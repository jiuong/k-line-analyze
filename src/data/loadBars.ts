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
  return loadBarsFixtureFile(filePath);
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
 * covering local data when available. A range query may use another file of the
 * same symbol and timeframe. Range results keep `from <= time <= to`. Count mode
 * is not clipped and does not borrow another file.
 */
export async function loadBarsWithMeta(
  params: FetchBarsParams,
  options: LoadBarsOptions = {},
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
      : await findCoveringSibling(query, options.storeRoot, filePath);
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
 * Range queries only. Among other fixtures for this symbol and timeframe,
 * keep the one with the shortest span that still covers the query.
 */
async function findCoveringSibling(
  query: FetchBarsParams,
  storeRoot: string | undefined,
  exactPath: string,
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
  const exact = path.resolve(exactPath);
  let best: { file: BarsFixtureFile; span: number } | undefined;
  for (const name of names) {
    if (!name.endsWith(".json") || !name.startsWith(prefix)) continue;
    const filePath = path.join(root, name);
    if (path.resolve(filePath) === exact) continue;
    let file: BarsFixtureFile | null;
    try {
      file = await tryReadLocal(filePath);
    } catch {
      continue;
    }
    if (!file || !barsCoverQuery(file.data, query)) continue;
    const span = barSpan(file.data);
    if (!best || span < best.span) best = { file, span };
  }
  return best?.file ?? null;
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
