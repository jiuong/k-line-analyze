import { Worker } from "node:worker_threads";
import type { Bar } from "../types/bars.js";
import type { BarTouchPaths } from "../utils/barTouchPath.js";
import type { SetupReport } from "../utils/setupMeasure.js";
import { bundleWorker } from "./bundleWorker.js";
import type { MonitorReviewRequest } from "./monitorReviewScan.js";
import type { ReviewRunOptions } from "./reviewModel.js";

export { reviewClosedBars, type MonitorReviewRequest } from "./monitorReviewScan.js";

export type MonitorReviewResponse = {
  id: number;
  reports?: SetupReport[];
  error?: string;
};

type Pending = {
  resolve: (reports: SetupReport[]) => void;
  reject: (err: Error) => void;
};

let worker: Worker | undefined;
let opening: Promise<Worker> | undefined;
let seq = 0;
const pending = new Map<number, Pending>();

function openWorker(): Promise<Worker> {
  if (worker) return Promise.resolve(worker);
  if (!opening) {
    opening = createWorker().finally(() => {
      opening = undefined;
    });
  }
  return opening;
}

async function createWorker(): Promise<Worker> {
  const thread = new Worker(
    await bundleWorker(new URL("./monitorReviewWorker.ts", import.meta.url), "monitor-review-"),
    { execArgv: [] },
  );
  thread.on("message", (message: MonitorReviewResponse) => {
    const job = pending.get(message.id);
    if (!job) return;
    pending.delete(message.id);
    if (message.error) job.reject(new Error(message.error));
    else job.resolve(message.reports ?? []);
  });
  thread.on("error", (err) => {
    failPending(err instanceof Error ? err : new Error(String(err)));
  });
  thread.on("exit", (code) => {
    if (worker === thread) worker = undefined;
    if (pending.size > 0) failPending(new Error(`monitor review stopped (${code})`));
  });
  thread.unref();
  worker = thread;
  return thread;
}

function failPending(err: Error): void {
  const jobs = [...pending.values()];
  pending.clear();
  for (const job of jobs) job.reject(err);
}

/** Run `runReview` off the request thread. */
export function reviewMonitorBars(
  bars: readonly Bar[],
  measureIds: readonly string[],
  options?: ReviewRunOptions,
  touchPaths?: BarTouchPaths,
): Promise<SetupReport[]> {
  if (measureIds.length === 0 || bars.length === 0) return Promise.resolve([]);
  const id = ++seq;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    void openWorker()
      .then((thread) => {
        thread.postMessage({
          id,
          bars: [...bars],
          measureIds: [...measureIds],
          options,
          touchPaths,
        } satisfies MonitorReviewRequest);
      })
      .catch((err: unknown) => {
        if (!pending.delete(id)) return;
        reject(err instanceof Error ? err : new Error(String(err)));
      });
  });
}
