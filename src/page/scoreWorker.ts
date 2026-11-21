import { parentPort, workerData } from "node:worker_threads";
import { iterateScoreRows, type ScoreJobRequest } from "./scoreJob.js";
import type { ScoreWorkerMessage } from "./scoreLaunch.js";

function post(message: ScoreWorkerMessage): void {
  parentPort?.postMessage(message);
}

async function main(): Promise<void> {
  try {
    const request = workerData as ScoreJobRequest;
    for await (const row of iterateScoreRows(request)) {
      post({ type: "row", row });
    }
    post({ type: "done" });
  } catch (err) {
    post({
      type: "error",
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

void main();
