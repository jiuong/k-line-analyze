import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { barsStorePath, writeBarsFixture } from "../../src/data/barsStore.js";
import { Mt5ApiError } from "../../src/data/fetchBars.js";
import { loadBars, loadBarsWithMeta } from "../../src/data/loadBars.js";
import { loadBarsFixtureFile } from "../../src/data/loadBarsFixture.js";
import { timeframeSeconds, type Bar, type FetchBarsParams } from "../../src/types/bars.js";

const params: FetchBarsParams = {
  symbol: "EURUSD",
  timeframe: "H1",
  from: 100,
  to: 300,
};

const coveringBars = [
  { time: 100, open: 1, high: 1, low: 1, close: 1 },
  { time: 200, open: 1, high: 1, low: 1, close: 1 },
  { time: 300, open: 1, high: 1, low: 1, close: 1 },
];

const remoteBody = {
  data: [
    { time: 100, open: 2, high: 2, low: 2, close: 2 },
    { time: 200, open: 2, high: 2, low: 2, close: 2 },
    { time: 300, open: 2, high: 2, low: 2, close: 2 },
  ],
  meta: {
    symbol: "EURUSD",
    timeframe: "H1",
    count: 3,
    source: "mt5",
  },
};

describe("loadBars read-through", () => {
  it("local hit does not call fetch", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "kline-rt-"));
    await writeBarsFixture(
      params,
      { data: coveringBars, meta: { symbol: "EURUSD", timeframe: "H1", count: 3 } },
      { storeRoot: root },
    );

    const fetchImpl = vi.fn();
    const result = await loadBarsWithMeta(params, {
      storeRoot: root,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      baseUrl: "http://127.0.0.1:8000/api/v1",
    });

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(result.source).toBe("local");
    expect(result.data[0]!.close).toBe(1);
  });

  it("miss fetches, write-backs, then second call hits local", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "kline-rt-"));
    const fetchImpl = vi.fn(
      async () => new Response(JSON.stringify(remoteBody), { status: 200 }),
    );

    const first = await loadBarsWithMeta(params, {
      storeRoot: root,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      baseUrl: "http://127.0.0.1:8000/api/v1",
    });
    expect(first.source).toBe("mt5");
    expect(first.data[0]!.close).toBe(2);
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    const second = await loadBarsWithMeta(params, {
      storeRoot: root,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      baseUrl: "http://127.0.0.1:8000/api/v1",
    });
    expect(second.source).toBe("local");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("invalid fixture JSON still fetches MT5", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "kline-rt-"));
    const file = barsStorePath(params, root);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, "{ not json", "utf8");
    const fetchImpl = vi.fn(
      async () => new Response(JSON.stringify(remoteBody), { status: 200 }),
    );

    const result = await loadBarsWithMeta(params, {
      storeRoot: root,
      refresh: true,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      baseUrl: "http://127.0.0.1:8000/api/v1",
    });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(result.source).toBe("mt5");
    expect(result.data[0]!.close).toBe(2);
    const saved = await loadBarsFixtureFile(file);
    expect(saved.data[0]!.close).toBe(2);
  });

  it("shares one MT5 call across identical in-flight loads", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "kline-rt-"));
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const fetchImpl = vi.fn(async () => {
      await gate;
      return new Response(JSON.stringify(remoteBody), { status: 200 });
    });
    const options = {
      storeRoot: root,
      refresh: true,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      baseUrl: "http://127.0.0.1:8000/api/v1",
    };
    const pending = Promise.all([
      loadBarsWithMeta(params, options),
      loadBarsWithMeta(params, options),
    ]);
    await vi.waitUntil(() => fetchImpl.mock.calls.length === 1);
    release();
    const [first, second] = await pending;
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(first.data).toEqual(second.data);
    expect(first.source).toBe("mt5");
  });

  it("refresh forces MT5 even when local covers", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "kline-rt-"));
    await writeBarsFixture(
      params,
      { data: coveringBars, meta: { symbol: "EURUSD", timeframe: "H1", count: 3 } },
      { storeRoot: root },
    );

    const fetchImpl = vi.fn(
      async () => new Response(JSON.stringify(remoteBody), { status: 200 }),
    );

    const result = await loadBarsWithMeta(params, {
      storeRoot: root,
      refresh: true,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      baseUrl: "http://127.0.0.1:8000/api/v1",
    });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(result.source).toBe("mt5");
    expect(result.data[0]!.close).toBe(2);
  });

  it("offline: MT5 down with covering local returns local", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "kline-rt-"));
    await writeBarsFixture(
      params,
      { data: coveringBars, meta: { symbol: "EURUSD", timeframe: "H1", count: 3 } },
      { storeRoot: root },
    );

    const fetchImpl = vi.fn(async () => {
      throw new Mt5ApiError("NETWORK", "down", 0);
    });

    const result = await loadBarsWithMeta(params, {
      storeRoot: root,
      refresh: true,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      baseUrl: "http://127.0.0.1:8000/api/v1",
    });

    expect(result.source).toBe("local");
    expect(result.meta.degraded).toBe(true);
    expect(result.data[0]!.close).toBe(1);
  });

  it("uses the covering cache when MT5 times out", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "kline-rt-"));
    await writeBarsFixture(
      params,
      { data: coveringBars, meta: { symbol: "EURUSD", timeframe: "H1", count: 3 } },
      { storeRoot: root },
    );
    const fetchImpl = vi.fn((_url: string, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(init.signal?.reason ?? new Error("aborted"));
        });
      });
    });

    const result = await loadBarsWithMeta(params, {
      storeRoot: root,
      refresh: true,
      timeoutMs: 20,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      baseUrl: "http://127.0.0.1:8000/api/v1",
    });

    expect(result.source).toBe("local");
    expect(result.meta.degraded).toBe(true);
    expect(result.data.map((item) => item.close)).toEqual([1, 1, 1]);
  });

  it("offline: a wider file of the same symbol covers a different window", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "kline-rt-"));
    const wider: FetchBarsParams = {
      symbol: "EURUSD",
      timeframe: "H1",
      from: 50,
      to: 400,
    };
    await writeBarsFixture(
      wider,
      {
        data: [bar(50), bar(100), bar(200), bar(300), bar(400)],
        meta: { symbol: "EURUSD", timeframe: "H1", count: 5 },
      },
      { storeRoot: root },
    );
    const fetchImpl = vi.fn(async () => {
      throw new Mt5ApiError("NETWORK", "fetch failed", 0);
    });

    const result = await loadBarsWithMeta(params, {
      storeRoot: root,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      baseUrl: "http://127.0.0.1:8000/api/v1",
    });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(result.source).toBe("local");
    expect(result.meta.degraded).toBe(true);
    expect(result.data.map((item) => item.time)).toEqual([100, 200, 300]);
  });

  it("a wider local file does not replace a successful MT5 pull", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "kline-rt-"));
    await writeBarsFixture(
      { symbol: "EURUSD", timeframe: "H1", from: 50, to: 400 },
      {
        data: [bar(50), bar(100), bar(200), bar(300), bar(400)],
        meta: { symbol: "EURUSD", timeframe: "H1", count: 5 },
      },
      { storeRoot: root },
    );
    const fetchImpl = vi.fn(
      async () => new Response(JSON.stringify(remoteBody), { status: 200 }),
    );

    const result = await loadBarsWithMeta(params, {
      storeRoot: root,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      baseUrl: "http://127.0.0.1:8000/api/v1",
    });

    expect(result.source).toBe("mt5");
    expect(result.data[0]!.close).toBe(2);
  });

  it("offline: keeps the tighter covering file", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "kline-rt-"));
    await writeBarsFixture(
      { symbol: "EURUSD", timeframe: "H1", from: 0, to: 900 },
      {
        data: [bar(0, 1), bar(100, 1), bar(300, 1), bar(900, 1)],
        meta: { symbol: "EURUSD", timeframe: "H1", count: 4 },
      },
      { storeRoot: root },
    );
    await writeBarsFixture(
      { symbol: "EURUSD", timeframe: "H1", from: 80, to: 320 },
      {
        data: [bar(80, 9), bar(100, 9), bar(300, 9), bar(320, 9)],
        meta: { symbol: "EURUSD", timeframe: "H1", count: 4 },
      },
      { storeRoot: root },
    );
    const fetchImpl = vi.fn(async () => {
      throw new Mt5ApiError("NETWORK", "fetch failed", 0);
    });

    const result = await loadBarsWithMeta(params, {
      storeRoot: root,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      baseUrl: "http://127.0.0.1:8000/api/v1",
    });

    expect(result.data.map((item) => item.close)).toEqual([9, 9]);
  });

  it("offline: joins two files that only cover the window together", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "kline-rt-"));
    await writeBarsFixture(
      { symbol: "EURUSD", timeframe: "H1", from: 50, to: 100 },
      {
        data: [bar(50, 1), bar(100, 1)],
        meta: { symbol: "EURUSD", timeframe: "H1", count: 2 },
      },
      { storeRoot: root },
    );
    await writeBarsFixture(
      { symbol: "EURUSD", timeframe: "H1", from: 200, to: 400 },
      {
        data: [bar(200, 4), bar(300, 4), bar(400, 4)],
        meta: { symbol: "EURUSD", timeframe: "H1", count: 3 },
      },
      { storeRoot: root },
    );
    const fetchImpl = vi.fn(async () => {
      throw new Mt5ApiError("NETWORK", "fetch failed", 0);
    });

    const result = await loadBarsWithMeta(params, {
      storeRoot: root,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      baseUrl: "http://127.0.0.1:8000/api/v1",
    });

    expect(result.data.map((item) => item.time)).toEqual([100, 200, 300]);
    expect(result.data.map((item) => item.close)).toEqual([1, 4, 4]);
  });

  it("MT5 down without covering local rethrows", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "kline-rt-"));
    const incomplete = [
      { time: 200, open: 1, high: 1, low: 1, close: 1 },
      { time: 300, open: 1, high: 1, low: 1, close: 1 },
    ];
    await writeBarsFixture(
      params,
      { data: incomplete, meta: { symbol: "EURUSD", timeframe: "H1", count: 2 } },
      { storeRoot: root },
    );

    const fetchImpl = vi.fn(async () => {
      throw new Mt5ApiError("NETWORK", "down", 0);
    });

    await expect(
      loadBars(params, {
        storeRoot: root,
        refresh: true,
        fetchImpl: fetchImpl as unknown as typeof fetch,
        baseUrl: "http://127.0.0.1:8000/api/v1",
      }),
    ).rejects.toBeInstanceOf(Mt5ApiError);
  });

  it("drops bars outside from/to and writes that window", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "kline-rt-"));
    const window: FetchBarsParams = {
      symbol: "EURUSD",
      timeframe: "H1",
      from: 100,
      to: 250,
    };
    const fetchImpl = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            data: [bar(50), bar(100), bar(200), bar(300)],
            meta: { symbol: "EURUSD", timeframe: "H1", count: 4, source: "mt5" },
          }),
          { status: 200 },
        ),
    );

    const result = await loadBarsWithMeta(window, {
      storeRoot: root,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      baseUrl: "http://127.0.0.1:8000/api/v1",
    });

    expect(result.data.map((item) => item.time)).toEqual([100, 200]);
    expect(result.meta.count).toBe(2);
    const saved = await loadBarsFixtureFile(barsStorePath(window, root));
    expect(saved.data.map((item) => item.time)).toEqual([100, 200]);
  });

  it("local hit still drops bars outside the window", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "kline-rt-"));
    await writeBarsFixture(
      params,
      {
        data: [bar(50), bar(100), bar(200), bar(400)],
        meta: { symbol: "EURUSD", timeframe: "H1", count: 4 },
      },
      { storeRoot: root },
    );
    const fetchImpl = vi.fn();

    const result = await loadBarsWithMeta(params, {
      storeRoot: root,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      baseUrl: "http://127.0.0.1:8000/api/v1",
    });

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(result.data.map((item) => item.time)).toEqual([100, 200]);
    expect(result.source).toBe("local");
  });

  it("does not clip when count is set", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "kline-rt-"));
    const counted: FetchBarsParams = {
      symbol: "EURUSD",
      timeframe: "H1",
      from: 100,
      to: 200,
      count: 3,
    };
    const fetchImpl = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            data: [bar(100), bar(200), bar(300)],
            meta: { symbol: "EURUSD", timeframe: "H1", count: 3, source: "mt5" },
          }),
          { status: 200 },
        ),
    );

    const result = await loadBarsWithMeta(counted, {
      storeRoot: root,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      baseUrl: "http://127.0.0.1:8000/api/v1",
    });

    expect(result.data.map((item) => item.time)).toEqual([100, 200, 300]);
  });

  it("to-only request uses a 100-bar lookback from", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "kline-rt-"));
    const to = 1_000_000;
    const from = to - 100 * timeframeSeconds("H1");
    const fetchImpl = vi.fn(async (url: string | URL) => {
      const href = String(url);
      expect(href).toContain(`from=${from}`);
      expect(href).toContain(`to=${to}`);
      expect(href).not.toContain("count=");
      return new Response(
        JSON.stringify({
          data: [bar(from), bar(to), bar(to + timeframeSeconds("H1"))],
          meta: { symbol: "EURUSD", timeframe: "H1", count: 3, source: "mt5" },
        }),
        { status: 200 },
      );
    });

    const result = await loadBarsWithMeta(
      { symbol: "EURUSD", timeframe: "H1", to },
      {
        storeRoot: root,
        fetchImpl: fetchImpl as unknown as typeof fetch,
        baseUrl: "http://127.0.0.1:8000/api/v1",
      },
    );

    expect(result.data.map((item) => item.time)).toEqual([from, to]);
  });
});

function bar(time: number, close = 1): Bar {
  return { time, open: close, high: close, low: close, close };
}
