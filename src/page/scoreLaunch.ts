import { randomUUID } from "node:crypto";
import { Worker } from "node:worker_threads";
import { scoreJobTotal, type ScoreJobRequest, type ScoreRow } from "./scoreJob.js";

export type ScoreJobStatus = "running" | "done" | "error";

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

export function createScoreJob(): ScoreJobState {
  const job: ScoreJobState = { id: randomUUID(), status: "running", total: 0, rows: [] };
  jobs.set(job.id, job);
  return job;
}

export function getScoreJob(id: string): ScoreJobState | undefined {
  return jobs.get(id);
}

export function clearScoreJobs(): void {
  jobs.clear();
}

/** Run the job off the request thread so `/api/bars` can still be served. */
export function launchScoreWorker(request: ScoreJobRequest, job: ScoreJobState): void {
  job.total = scoreJobTotal(request);
  const worker = new Worker(new URL("./scoreWorker.ts", import.meta.url), {
    execArgv: ["--import", "tsx"],
    workerData: request,
  });
  worker.on("message", (message: ScoreWorkerMessage) => {
    if (message.type === "row") job.rows.push(message.row);
    else if (message.type === "done") job.status = "done";
    else {
      job.status = "error";
      job.error = message.error;
    }
  });
  worker.on("error", (err) => {
    job.status = "error";
    job.error = err instanceof Error ? err.message : String(err);
  });
  worker.on("exit", () => {
    if (job.status === "running") {
      job.status = "error";
      job.error = "考核中断";
    }
  });
}
