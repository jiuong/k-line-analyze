import { describe, expect, it } from "vitest";
import {
  applyScoreWorkerMessage,
  cancelScoreJob,
  clearScoreJobs,
  createScoreJob,
  noteWorkerExit,
} from "../../src/page/scoreLaunch.js";

const row = {
  symbol: "XAUUSD",
  timeframe: "M5",
  from: 1,
  to: 2,
  functionId: "measureSecondEntry",
  functionLabel: "Second entry",
  winRate: null,
  avgPayoffRatio: null,
  expectancy: null,
  count: 0,
  wins: 0,
  losses: 0,
  open: 0,
  unfilled: 0,
};

describe("cancelScoreJob", () => {
  it("stays cancelled when the worker exits or sends a late row", () => {
    clearScoreJobs();
    const job = createScoreJob();
    expect(cancelScoreJob(job.id)?.status).toBe("cancelled");
    applyScoreWorkerMessage(job, { type: "row", row });
    applyScoreWorkerMessage(job, { type: "done" });
    noteWorkerExit(job);
    expect(job.status).toBe("cancelled");
    expect(job.rows).toEqual([]);
    expect(job.error).toBe("已取消");
  });

  it("marks a worker that exits while running as interrupted", () => {
    clearScoreJobs();
    const job = createScoreJob();
    noteWorkerExit(job);
    expect(job.status).toBe("error");
    expect(job.error).toBe("考核中断");
  });
});
