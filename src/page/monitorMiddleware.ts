import type { IncomingMessage, ServerResponse } from "node:http";
import { sendJson } from "./sendJson.js";
import {
  MonitorJournalError,
  assertMonitorName,
  parseMonitorBody,
} from "./monitorJournal.js";
import { readMonitorJournal, writeMonitorJournal } from "./monitorStore.js";

export async function handleMonitorHttp(
  req: IncomingMessage,
  res: ServerResponse,
  storeRoot?: string,
): Promise<boolean> {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  if (url.pathname !== "/api/monitor/journal") return false;

  try {
    const symbol = url.searchParams.get("symbol") ?? "";
    const timeframe = assertMonitorName(symbol, url.searchParams.get("timeframe") ?? "");
    if (req.method === "GET") {
      sendJson(res, 200, await readMonitorJournal(symbol, timeframe, storeRoot));
      return true;
    }
    if (req.method === "PUT") {
      const text = await readBody(req);
      let parsed: unknown;
      try {
        parsed = JSON.parse(text) as unknown;
      } catch {
        throw new MonitorJournalError(400, "journal must be JSON");
      }
      const journal = parseMonitorBody(parsed, symbol, timeframe);
      await writeMonitorJournal(journal, storeRoot);
      sendJson(res, 200, journal);
      return true;
    }
    sendJson(res, 405, { error: "method not allowed" });
    return true;
  } catch (err) {
    const status = err instanceof MonitorJournalError ? err.status : 500;
    const message = err instanceof Error ? err.message : String(err);
    sendJson(res, status, { error: message });
    return true;
  }
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer | string) => {
      chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
      if (chunks.reduce((sum, item) => sum + item.length, 0) > 2_000_000) {
        reject(new MonitorJournalError(400, "journal is too large"));
      }
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}
