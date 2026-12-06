import { availableParallelism, cpus } from "node:os";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Bar } from "../src/types/bars.js";
import type { ScoreJudgeSet, ScoreRow, ScoreSetConfig } from "./score-set.js";
import type { ScoreWorkerRequest, ScoreWorkerResponse } from "./score-worker.js";

/** `symbol|timeframe|from|to`. The same window is loaded once per run. */
export function scoreWindowKey(part: {
  symbol: string;
  timeframe: string;
  from: number;
  to: number | undefined;
}): string {
  return `${part.symbol}|${part.timeframe}|${part.from}|${part.to ?? "last"}`;
}

export function hardwareParallelism(): number {
  if (typeof availableParallelism === "function") {
    const count = availableParallelism();
    if (count >= 1) return count;
  }
  const count = cpus().length;
  return count > 0 ? count : 1;
}

/** One worker per set, capped by the requested job count. A single set stays on the caller. */
export function resolveWorkerCount(requested: number, setCount: number): number {
  if (setCount <= 1) return 1;
  const jobs = Number.isFinite(requested) ? Math.floor(requested) : 1;
  if (jobs <= 1) return 1;
  return Math.min(setCount, jobs);
}

export type ScoreWorkerLaunch = {
  url: URL;
  execArgv?: string[];
};

/** `.ts` entries (tsx, vitest) load the worker through tsx. Compiled `.js` does not. */
export function scoreWorkerLaunch(entryUrl: string = import.meta.url): ScoreWorkerLaunch {
  const filename = fileURLToPath(entryUrl);
  const fromSource = filename.endsWith(".ts");
  const worker = fromSource ? "score-worker.ts" : "score-worker.js";
  return {
    url: pathToFileURL(path.join(path.dirname(filename), worker)),
    ...(fromSource ? { execArgv: ["--import", "tsx"] } : {}),
  };
}

/**
 * Drop `bars` when this worker already received the window.
 * The returned set is a copy; `known` is left unchanged.
 */
export function attachWorkerBars(
  known: ReadonlySet<string>,
  message: ScoreWorkerRequest,
): { known: Set<string>; message: ScoreWorkerRequest } {
  if (known.has(message.cacheKey)) {
    return {
      known: new Set(known),
      message: {
        jobId: message.jobId,
        cacheKey: message.cacheKey,
        config: message.config,
        set: message.set,
      },
    };
  }
  const next = new Set(known);
  next.add(message.cacheKey);
  return { known: next, message };
}

/**
 * Run independent set jobs with a concurrency cap.
 * A cache key is loaded once. A load or run failure stops new work and rejects.
 */
export async function runSetPool<TJob extends { cacheKey: string }, TLoaded, TRow>(options: {
  jobs: readonly TJob[];
  concurrency: number;
  load: (cacheKey: string) => Promise<TLoaded>;
  run: (job: TJob, loaded: TLoaded) => Promise<TRow>;
}): Promise<TRow[]> {
  const { jobs } = options;
  if (jobs.length === 0) return [];
  const limit = Math.max(1, Math.min(Math.floor(options.concurrency) || 1, jobs.length));
  const results = new Array<TRow>(jobs.length);
  const pendingLoads = new Map<string, Promise<TLoaded>>();
  let failed: Error | null = null;
  let cursor = 0;

  const fail = (err: unknown): void => {
    if (failed === null) {
      failed = err instanceof Error ? err : new Error(String(err));
    }
  };

  const loadKey = (key: string): Promise<TLoaded> => {
    const existing = pendingLoads.get(key);
    if (existing !== undefined) return existing;
    const created = Promise.resolve().then(() => options.load(key));
    pendingLoads.set(key, created);
    return created;
  };

  const loops = Array.from({ length: limit }, async () => {
    for (;;) {
      if (failed !== null) return;
      const index = cursor;
      cursor += 1;
      if (index >= jobs.length) return;
      if (failed !== null) return;
      const job = jobs[index]!;
      try {
        const loaded = await loadKey(job.cacheKey);
        if (failed !== null) return;
        const row = await options.run(job, loaded);
        if (failed !== null) return;
        results[index] = row;
      } catch (err) {
        fail(err);
        return;
      }
    }
  });

  await Promise.all(loops);
  if (failed !== null) throw failed;
  return results;
}

type Slot = {
  worker: Worker;
  keys: Set<string>;
  dead: boolean;
  exited: Promise<void>;
  markExited: () => void;
  pending?: {
    jobId: number;
    resolve: (row: ScoreRow) => void;
    reject: (err: Error) => void;
  };
};

/**
 * Persistent worker threads for judge sets.
 * Each worker stores bars by cache key and only receives a window once.
 */
export class ScoreWorkerPool {
  private readonly slots: Slot[] = [];
  private readonly idle: Slot[] = [];
  private readonly waiters: Array<{
    resolve: (slot: Slot) => void;
    reject: (err: Error) => void;
  }> = [];
  private closed = false;
  private error: Error | null = null;

  constructor(count: number, launch: ScoreWorkerLaunch = scoreWorkerLaunch()) {
    const size = Math.max(1, Math.floor(count));
    for (let index = 0; index < size; index += 1) {
      const worker = new Worker(launch.url, {
        ...(launch.execArgv !== undefined ? { execArgv: launch.execArgv } : {}),
      });
      let markExited: () => void = () => {};
      const exited = new Promise<void>((resolve) => {
        markExited = resolve;
      });
      const slot: Slot = { worker, keys: new Set(), dead: false, exited, markExited };
      worker.on("message", (message: ScoreWorkerResponse) => {
        this.onMessage(slot, message);
      });
      worker.on("error", (err) => {
        this.killSlot(slot, err);
      });
      worker.on("exit", (code) => {
        slot.markExited();
        if (slot.dead) return;
        this.killSlot(slot, new Error(`score worker exited (${code ?? "null"})`));
      });
      this.slots.push(slot);
      this.idle.push(slot);
    }
  }

  async run(input: {
    jobId: number;
    cacheKey: string;
    bars: Bar[];
    config: ScoreSetConfig;
    set: ScoreJudgeSet;
  }): Promise<ScoreRow> {
    const slot = await this.acquire();
    const packed = attachWorkerBars(slot.keys, input);
    slot.keys = packed.known;
    try {
      return await this.send(slot, packed.message);
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      this.stop(error);
      throw error;
    } finally {
      this.release(slot);
    }
  }

  async close(): Promise<void> {
    if (!this.closed) {
      this.closed = true;
      const pending = this.waiters.splice(0);
      for (const waiter of pending) {
        waiter.reject(this.error ?? new Error("score worker pool is closed"));
      }
    }
    for (const slot of this.slots) {
      if (!slot.dead) {
        slot.dead = true;
        void slot.worker.terminate();
      }
    }
    await Promise.all(this.slots.map((slot) => slot.exited));
  }

  private acquire(): Promise<Slot> {
    if (this.error !== null) return Promise.reject(this.error);
    const slot = this.idle.pop();
    if (slot !== undefined) return Promise.resolve(slot);
    return new Promise((resolve, reject) => {
      this.waiters.push({ resolve, reject });
    });
  }

  private release(slot: Slot): void {
    if (slot.dead || this.closed) return;
    const waiter = this.waiters.shift();
    if (waiter !== undefined) {
      if (this.error !== null) waiter.reject(this.error);
      else waiter.resolve(slot);
      return;
    }
    this.idle.push(slot);
  }

  private send(slot: Slot, message: ScoreWorkerRequest): Promise<ScoreRow> {
    return new Promise((resolve, reject) => {
      slot.pending = { jobId: message.jobId, resolve, reject };
      slot.worker.postMessage(message);
    });
  }

  private onMessage(slot: Slot, message: ScoreWorkerResponse): void {
    const pending = slot.pending;
    if (pending === undefined || pending.jobId !== message.jobId) {
      const err = new Error(`score worker job mismatch: ${message.jobId}`);
      if (pending !== undefined) {
        slot.pending = undefined;
        pending.reject(err);
      }
      this.stop(err);
      return;
    }
    slot.pending = undefined;
    if (message.error !== undefined) {
      pending.reject(new Error(message.error));
      return;
    }
    if (message.row === undefined) {
      pending.reject(new Error("score worker returned an empty result"));
      return;
    }
    pending.resolve(message.row);
  }

  private killSlot(slot: Slot, err: unknown): void {
    if (slot.dead) return;
    slot.dead = true;
    const error = err instanceof Error ? err : new Error(String(err));
    const pending = slot.pending;
    slot.pending = undefined;
    pending?.reject(error);
    this.stop(error);
  }

  private stop(err: Error): void {
    if (this.error !== null) return;
    this.error = err;
    this.closed = true;
    const waiters = this.waiters.splice(0);
    for (const waiter of waiters) waiter.reject(err);
    for (const slot of this.slots) {
      const pending = slot.pending;
      slot.pending = undefined;
      pending?.reject(err);
      slot.dead = true;
      void slot.worker.terminate();
    }
  }
}
