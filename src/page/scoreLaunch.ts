import { randomUUID } from "node:crypto";
import { Worker } from "node:worker_threads";
import { bundleWorker } from "./bundleWorker.js";
import { scoreJobTotal, type ScoreJobRequest, type ScoreRow } from "./scoreJob.js";

export type ScoreJobStatus = "running" | "done" | "error" | "cancelled";

export type ScoreJobState = {
  id: string;
  status: ScoreJobStatus;
  total: number;
  rows: ScoreRow[];
  error?: string;
};

export type ScoreWorkerMessage =
  | { type: "row"; row: ScoreRow }
  | { type: "done" }
  | { type: "error"; error: string };

const jobs = new Map<string, ScoreJobState>();
const workers = new Map<string, Worker>();

export function createScoreJob(): ScoreJobState {
  const job: ScoreJobState = { id: randomUUID(), status: "running", total: 0, rows: [] };
  jobs.set(job.id, job);
  return job;
}

export function getScoreJob(id: string): ScoreJobState | undefined {
  return jobs.get(id);
}

export function clearScoreJobs(): void {
  for (const worker of workers.values()) void worker.terminate();
  workers.clear();
  jobs.clear();
}

/** Ignore a worker update after the job was cancelled. */
export function applyScoreWorkerMessage(
  job: ScoreJobState,
  message: ScoreWorkerMessage,
): void {
  if (job.status === "cancelled") return;
  if (message.type === "row") job.rows.push(message.row);
  else if (message.type === "done") job.status = "done";
  else {
    job.status = "error";
    job.error = message.error;
  }
}

/** A cancelled job stays cancelled. A still-running worker becomes 考核中断. */
export function noteWorkerExit(job: ScoreJobState): void {
  if (job.status === "running") {
    job.status = "error";
    job.error = "考核中断";
  }
}

/** Run the job off the request thread so `/api/bars` can still be served. */
export function launchScoreWorker(request: ScoreJobRequest, job: ScoreJobState): void {
  job.total = scoreJobTotal(request);
  const entry = new URL("./scoreWorker.ts", import.meta.url);
  void bundleWorker(entry, "score-worker-")
    .then((url) => {
      if (job.status !== "running" || !jobs.has(job.id)) return;
      const worker = new Worker(url, { execArgv: [], workerData: request });
      workers.set(job.id, worker);
      worker.on("message", (message: ScoreWorkerMessage) => {
        applyScoreWorkerMessage(job, message);
      });
      worker.on("error", (err) => {
        if (job.status === "cancelled") return;
        job.status = "error";
        job.error = err instanceof Error ? err.message : String(err);
      });
      worker.on("exit", () => {
        workers.delete(job.id);
        noteWorkerExit(job);
      });
    })
    .catch((err: unknown) => {
      if (job.status !== "running" || !jobs.has(job.id)) return;
      job.status = "error";
      job.error = err instanceof Error ? err.message : String(err);
    });
}

/** Stop a running job. A finished job is left as it is. */
export function cancelScoreJob(id: string): ScoreJobState | undefined {
  const job = jobs.get(id);
  if (!job) return undefined;
  if (job.status !== "running") return job;
  job.status = "cancelled";
  job.error = "已取消";
  const worker = workers.get(id);
  void worker?.terminate();
  return job;
}
