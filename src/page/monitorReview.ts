import { Worker } from "node:worker_threads";
import type { ReviewRunOptions } from "./reviewModel.js";
import { runReview } from "./reviewModel.js";
import type { Bar } from "../types/bars.js";
import type { SetupReport } from "../utils/setupMeasure.js";

export type MonitorReviewRequest = {
  id: number;
  bars: Bar[];
  measureIds: string[];
  options?: ReviewRunOptions;
};

export type MonitorReviewResponse = {
  id: number;
  reports?: SetupReport[];
  error?: string;
};

/** Closed bars only. An empty selection or an empty series scans nothing. */
export function reviewClosedBars(
  bars: readonly Bar[],
  measureIds: readonly string[],
  options?: ReviewRunOptions,
): SetupReport[] {
  if (measureIds.length === 0 || bars.length === 0) return [];
  return runReview(bars, { measureIds }, options).reports;
}

type Pending = {
  resolve: (reports: SetupReport[]) => void;
  reject: (err: Error) => void;
};

let worker: Worker | undefined;
let seq = 0;
const pending = new Map<number, Pending>();

function reviewWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL("./monitorReviewWorker.ts", import.meta.url), {
      execArgv: ["--import", "tsx"],
    });
    worker.on("message", (message: MonitorReviewResponse) => {
      const job = pending.get(message.id);
      if (!job) return;
      pending.delete(message.id);
      if (message.error) job.reject(new Error(message.error));
      else job.resolve(message.reports ?? []);
    });
    worker.on("error", (err) => {
      failPending(err instanceof Error ? err : new Error(String(err)));
    });
    worker.on("exit", (code) => {
      worker = undefined;
      if (pending.size > 0) failPending(new Error(`monitor review stopped (${code})`));
    });
  }
  return worker;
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
): Promise<SetupReport[]> {
  if (measureIds.length === 0 || bars.length === 0) return Promise.resolve([]);
  const id = ++seq;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    reviewWorker().postMessage({
      id,
      bars: [...bars],
      measureIds: [...measureIds],
      options,
    } satisfies MonitorReviewRequest);
  });
}
