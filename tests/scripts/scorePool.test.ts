import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { Bar } from "../../src/types/bars.js";
import {
  attachWorkerBars,
  resolveWorkerCount,
  runSetPool,
  scoreWindowKey,
  scoreWorkerLaunch,
  ScoreWorkerPool,
} from "../../scripts/score-pool.js";
import { scoreSet, type ScoreJudgeSet, type ScoreSetConfig } from "../../scripts/score-set.js";

function waitUntil(ready: () => boolean): Promise<void> {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const tick = (): void => {
      if (ready()) {
        resolve();
        return;
      }
      if (Date.now() - started > 2_000) {
        reject(new Error("timed out waiting for the pool"));
        return;
      }
      setTimeout(tick, 5);
    };
    tick();
  });
}

describe("resolveWorkerCount", () => {
  it("uses one thread for a single set or an explicit job count of 1", () => {
    expect(resolveWorkerCount(8, 1)).toBe(1);
    expect(resolveWorkerCount(1, 12)).toBe(1);
    expect(resolveWorkerCount(8, 3)).toBe(3);
    expect(resolveWorkerCount(4, 10)).toBe(4);
  });
});

describe("score window", () => {
  it("keys a window by symbol, timeframe, and range", () => {
    expect(
      scoreWindowKey({ symbol: "XAUUSD", timeframe: "M5", from: 10, to: 20 }),
    ).toBe("XAUUSD|M5|10|20");
    expect(
      scoreWindowKey({ symbol: "XAUUSD", timeframe: "H1", from: 10, to: undefined }),
    ).toBe("XAUUSD|H1|10|last");
  });

  it("loads a TypeScript worker through tsx and a compiled worker directly", () => {
    const source = scoreWorkerLaunch("file:///D:/trade/k-line-analyze/scripts/score-pool.ts");
    expect(fileURLToPath(source.url).endsWith("score-worker.ts")).toBe(true);
    expect(source.execArgv).toEqual(["--import", "tsx"]);

    const compiled = scoreWorkerLaunch(
      "file:///D:/trade/k-line-analyze/.score-dist/scripts/score-pool.js",
    );
    expect(fileURLToPath(compiled.url).endsWith("score-worker.js")).toBe(true);
    expect(compiled.execArgv).toBeUndefined();
  });
});

describe("attachWorkerBars", () => {
  const message = {
    jobId: 1,
    cacheKey: "XAUUSD|M5|1|2",
    bars: [{ time: 1, open: 1, high: 2, low: 0, close: 1 }],
    config: { from: 1 } as ScoreSetConfig,
    set: { name: "none", ids: [] },
  };

  it("sends bars once per worker and then only the cache key", () => {
    const first = attachWorkerBars(new Set(), message);
    expect(first.message.bars).toHaveLength(1);
    expect(first.known.has(message.cacheKey)).toBe(true);

    const second = attachWorkerBars(first.known, { ...message, jobId: 2 });
    expect(second.message.bars).toBeUndefined();
    expect(second.message.cacheKey).toBe(message.cacheKey);
    expect(message.bars).toHaveLength(1);
  });
});

describe("runSetPool", () => {
  it("fills results by job index when a later set finishes first", async () => {
    const rows = await runSetPool({
      jobs: [
        { cacheKey: "a", id: "slow" },
        { cacheKey: "b", id: "fast" },
      ],
      concurrency: 2,
      load: async (cacheKey) => ({ cacheKey }),
      run: async (job) => {
        await new Promise((resolve) => setTimeout(resolve, job.id === "slow" ? 40 : 5));
        return job.id;
      },
    });
    expect(rows).toEqual(["slow", "fast"]);
  });

  it("loads a shared window once", async () => {
    let loads = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const pending = runSetPool({
      jobs: [
        { cacheKey: "same", id: 1 },
        { cacheKey: "same", id: 2 },
      ],
      concurrency: 2,
      load: async () => {
        loads += 1;
        await gate;
        return { ok: true };
      },
      run: async (job) => job.id,
    });
    await waitUntil(() => loads === 1);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(loads).toBe(1);
    release();
    expect(await pending).toEqual([1, 2]);
  });

  it("caps in-flight loads and runs at the job count", async () => {
    let loadsStarted = 0;
    let releaseLoad!: () => void;
    const loadGate = new Promise<void>((resolve) => {
      releaseLoad = resolve;
    });
    const loading = runSetPool({
      jobs: ["a", "b", "c", "d"].map((cacheKey) => ({ cacheKey })),
      concurrency: 2,
      load: async (cacheKey) => {
        loadsStarted += 1;
        await loadGate;
        return { cacheKey };
      },
      run: async () => "ok",
    });
    await waitUntil(() => loadsStarted === 2);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(loadsStarted).toBe(2);
    releaseLoad();
    await loading;

    let runsStarted = 0;
    let runPeak = 0;
    let runActive = 0;
    let releaseRun!: () => void;
    const runGate = new Promise<void>((resolve) => {
      releaseRun = resolve;
    });
    const running = runSetPool({
      jobs: ["a", "b", "c", "d"].map((cacheKey) => ({ cacheKey })),
      concurrency: 2,
      load: async (cacheKey) => ({ cacheKey }),
      run: async () => {
        runsStarted += 1;
        runActive += 1;
        runPeak = Math.max(runPeak, runActive);
        await runGate;
        runActive -= 1;
        return "ok";
      },
    });
    await waitUntil(() => runsStarted === 2);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(runsStarted).toBe(2);
    expect(runPeak).toBe(2);
    releaseRun();
    await running;
  });

  it("does not dispatch later windows after a load failure", async () => {
    const loaded: string[] = [];
    const ran: string[] = [];
    await expect(
      runSetPool({
        jobs: [{ cacheKey: "bad" }, { cacheKey: "later" }],
        concurrency: 1,
        load: async (cacheKey) => {
          loaded.push(cacheKey);
          if (cacheKey === "bad") throw new Error("no bars");
          return { cacheKey };
        },
        run: async (job) => {
          ran.push(job.cacheKey);
          return job.cacheKey;
        },
      }),
    ).rejects.toThrow("no bars");
    expect(loaded).toEqual(["bad"]);
    expect(ran).toEqual([]);
  });

  it("does not start a later set after a run failure", async () => {
    const ran: string[] = [];
    await expect(
      runSetPool({
        jobs: [{ cacheKey: "a" }, { cacheKey: "b" }],
        concurrency: 1,
        load: async (cacheKey) => ({ cacheKey }),
        run: async (job) => {
          ran.push(job.cacheKey);
          if (job.cacheKey === "a") throw new Error("worker exited");
          return "ok";
        },
      }),
    ).rejects.toThrow("worker exited");
    expect(ran).toEqual(["a"]);
  });
});

describe("score worker pool", () => {
  it("returns judge sets in order and matches an in-process score", async () => {
    const start = 1_700_000_000;
    const series: Bar[] = Array.from({ length: 12 }, (_, index) => {
      const close = 100 + index;
      return {
        time: start + index * 300,
        open: close - 1,
        high: close + 2,
        low: close - 2,
        close,
      };
    });
    const config: ScoreSetConfig = {
      from: start,
      to: start + 11 * 300,
      functionId: "measureSecondEntry",
      target: "TP1",
      entryCount: 1,
      overlap: { partial: false, nested: false, outer: false },
      swingSpan: 2,
      tickSize: undefined,
      priceTolerance: undefined,
      entrySwingSpan: undefined,
      majorSwingSpan: undefined,
      minRewardRisk: undefined,
      scaleOutAtR: undefined,
      scaleOutFraction: undefined,
      breakevenAtR: undefined,
      includeTrades: true,
    };
    const sets: ScoreJudgeSet[] = [
      { name: "none", ids: [] },
      { name: "trend", ids: ["judgeTrendBar"] },
    ];
    const expected = sets.map((set) =>
      scoreSet(
        series.map((bar) => ({ ...bar })),
        config,
        set,
      ),
    );
    const pool = new ScoreWorkerPool(2);
    try {
      const rows = await runSetPool({
        jobs: sets.map((set, index) => ({ cacheKey: "XAUUSD|M5|0|1", set, index })),
        concurrency: 2,
        load: async () => ({ bars: series }),
        run: (job, loaded) =>
          pool.run({
            jobId: job.index,
            cacheKey: job.cacheKey,
            bars: loaded.bars,
            config,
            set: job.set,
          }),
      });
      expect(rows).toEqual(expected);
    } finally {
      await pool.close();
    }
  }, 30_000);
});
