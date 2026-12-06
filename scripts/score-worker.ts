import { parentPort } from "node:worker_threads";
import type { Bar } from "../src/types/bars.js";
import { scoreSet, type ScoreJudgeSet, type ScoreRow, type ScoreSetConfig } from "./score-set.js";

export type ScoreWorkerRequest = {
  jobId: number;
  cacheKey: string;
  bars?: Bar[];
  config: ScoreSetConfig;
  set: ScoreJudgeSet;
};

export type ScoreWorkerResponse = {
  jobId: number;
  row?: ScoreRow;
  error?: string;
};

const parent = parentPort;
if (parent === null) {
  throw new Error("score-worker must run as a worker thread");
}

const barsByKey = new Map<string, Bar[]>();

parent.on("message", (message: ScoreWorkerRequest) => {
  try {
    if (message.bars !== undefined) barsByKey.set(message.cacheKey, message.bars);
    const bars = barsByKey.get(message.cacheKey);
    if (bars === undefined) {
      throw new Error(`score worker missing bars for ${message.cacheKey}`);
    }
    const row = scoreSet(bars, message.config, message.set);
    const response: ScoreWorkerResponse = { jobId: message.jobId, row };
    parent.postMessage(response);
  } catch (err) {
    const response: ScoreWorkerResponse = {
      jobId: message.jobId,
      error: err instanceof Error ? err.message : String(err),
    };
    parent.postMessage(response);
  }
});
