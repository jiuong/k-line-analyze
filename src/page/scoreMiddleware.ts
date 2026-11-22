import type { IncomingMessage, ServerResponse } from "node:http";
import { sendJson } from "./sendJson.js";
import { parseScoreRequest, scoreJobTotal, type ScoreJobRequest } from "./scoreJob.js";
import {
  cancelScoreJob,
  createScoreJob,
  getScoreJob,
  launchScoreWorker,
  type ScoreJobState,
} from "./scoreLaunch.js";

export type ScoreLauncher = (request: ScoreJobRequest, job: ScoreJobState) => void;

const JOB_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Dev-server gate for `/api/score`. Returns false when the path is not ours. */
export async function handleScoreHttp(
  req: IncomingMessage,
  res: ServerResponse,
  launch: ScoreLauncher = launchScoreWorker,
): Promise<boolean> {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  if (url.pathname !== "/api/score" && !url.pathname.startsWith("/api/score/")) {
    return false;
  }

  if (url.pathname === "/api/score") {
    if (req.method !== "POST") {
      sendJson(res, 405, { error: "method not allowed" });
      return true;
    }
    try {
      const request = parseScoreRequest(JSON.parse(await readBody(req)) as unknown);
      const job = createScoreJob();
      job.total = scoreJobTotal(request);
      launch(request, job);
      sendJson(res, 202, { id: job.id });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      sendJson(res, 400, { error: message });
    }
    return true;
  }

  if (req.method !== "GET" && req.method !== "DELETE") {
    sendJson(res, 405, { error: "method not allowed" });
    return true;
  }
  const id = url.pathname.slice("/api/score/".length);
  if (!JOB_ID.test(id)) {
    sendJson(res, 404, { error: "score job not found" });
    return true;
  }
  if (req.method === "DELETE") {
    const cancelled = cancelScoreJob(id);
    if (!cancelled) {
      sendJson(res, 404, { error: "score job not found" });
      return true;
    }
    sendJson(res, 200, jobBody(cancelled));
    return true;
  }
  const job = getScoreJob(id);
  if (!job) {
    sendJson(res, 404, { error: "score job not found" });
    return true;
  }
  sendJson(res, 200, jobBody(job));
  return true;
}

function jobBody(job: ScoreJobState): {
  id: string;
  status: ScoreJobState["status"];
  total: number;
  rows: ScoreJobState["rows"];
  error?: string;
} {
  return {
    id: job.id,
    status: job.status,
    total: job.total,
    rows: job.rows,
    ...(job.error !== undefined ? { error: job.error } : {}),
  };
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer | string) => {
      chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}
