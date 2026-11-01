import { access } from "node:fs/promises";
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
  writeBarsFixture,
  type WriteBarsFixtureOptions,
} from "./barsStore.js";
import {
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
 * Read-through bars loader: prefer local JSON store when it covers the query;
 * otherwise fetch MT5 and write-back the clipped window. On MT5 failure, return
 * covering local data when available (offline). Range results keep
 * `from <= time <= to`. Count mode is not clipped.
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
    if (localCovers && local) {
      return windowedResult(
        local.data,
        {
          ...local.meta,
          source: "local",
          degraded: true,
          mt5_error: err instanceof Error ? err.message : String(err),
        },
        "local",
        local.pulledAt,
        query,
      );
    }
    throw err;
  }
}

export async function loadBars(
  params: FetchBarsParams,
  options: LoadBarsOptions = {},
): Promise<Bar[]> {
  const { data } = await loadBarsWithMeta(params, options);
  return data;
}
