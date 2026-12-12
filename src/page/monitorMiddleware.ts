import type { IncomingMessage, ServerResponse } from "node:http";
import { sendJson } from "./sendJson.js";
import {
  MonitorJournalError,
  assertMonitorName,
  deleteMonitorTrade,
  parseMonitorBody,
} from "./monitorJournal.js";
import {
  createLiveMonitorRunner,
  parseMonitorDelete,
  parseMonitorOptions,
  parseMonitorSession,
  sessionErrorStatus,
  type MonitorRunner,
  type MonitorSnapshot,
} from "./monitorRunner.js";
import { readMonitorJournal, writeMonitorJournal } from "./monitorStore.js";

export type MonitorHttpOptions = {
  storeRoot?: string;
  runner?: MonitorRunner;
};

let sharedRunner: MonitorRunner | undefined;

function liveRunner(storeRoot?: string): MonitorRunner {
  if (!sharedRunner) sharedRunner = createLiveMonitorRunner(storeRoot);
  return sharedRunner;
}

function httpOptions(storeRootOrOptions?: string | MonitorHttpOptions): MonitorHttpOptions {
  if (typeof storeRootOrOptions === "string" || storeRootOrOptions === undefined) {
    return { storeRoot: storeRootOrOptions };
  }
  return storeRootOrOptions;
}

export async function handleMonitorHttp(
  req: IncomingMessage,
  res: ServerResponse,
  storeRootOrOptions?: string | MonitorHttpOptions,
): Promise<boolean> {
  const options = httpOptions(storeRootOrOptions);
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  if (url.pathname === "/api/monitor/stream") {
    return streamMonitor(req, res, options.runner ?? liveRunner(options.storeRoot));
  }
  if (url.pathname === "/api/monitor/session" || url.pathname === "/api/monitor/session/delete") {
    return handleSession(req, res, url.pathname, options.runner ?? liveRunner(options.storeRoot), options.storeRoot);
  }
  if (url.pathname !== "/api/monitor/journal") return false;
  const storeRoot = options.storeRoot;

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

function streamMonitor(req: IncomingMessage, res: ServerResponse, runner: MonitorRunner): boolean {
  if (req.method !== "GET") {
    sendJson(res, 405, { error: "method not allowed" });
    return true;
  }
  res.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache",
    connection: "keep-alive",
  });
  const send = (snapshot: MonitorSnapshot) => {
    res.write(`data: ${JSON.stringify(snapshot)}\n\n`);
  };
  send(runner.snapshot());
  const unsubscribe = runner.subscribe(send);
  const ping = setInterval(() => {
    res.write(`: ping\n\n`);
  }, 15_000);
  const close = () => {
    clearInterval(ping);
    unsubscribe();
  };
  req.on("close", close);
  res.on("error", close);
  return true;
}

async function handleSession(
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string,
  runner: MonitorRunner,
  storeRoot?: string,
): Promise<boolean> {
  try {
    if (pathname === "/api/monitor/session/delete") {
      if (req.method !== "POST") {
        sendJson(res, 405, { error: "method not allowed" });
        return true;
      }
      const body = parseMonitorDelete(parseJson(await readBody(req)));
      const current = runner.snapshot();
      if (current.running && current.symbol === body.symbol && current.timeframe === body.timeframe) {
        await runner.deleteTrade(body.key);
      } else {
        const journal = await readMonitorJournal(body.symbol, body.timeframe, storeRoot);
        await writeMonitorJournal(deleteMonitorTrade(journal, body.key), storeRoot);
      }
      sendJson(res, 200, { ok: true });
      return true;
    }
    if (req.method === "POST") {
      const session = parseMonitorSession(parseJson(await readBody(req)));
      await runner.start(session);
      sendJson(res, 200, { running: true });
      return true;
    }
    if (req.method === "PATCH") {
      const next = parseMonitorOptions(parseJson(await readBody(req)));
      runner.update(next.measureIds, next.options);
      sendJson(res, 200, { running: true });
      return true;
    }
    if (req.method === "DELETE") {
      runner.stop();
      sendJson(res, 200, { running: false });
      return true;
    }
    sendJson(res, 405, { error: "method not allowed" });
    return true;
  } catch (err) {
    const parsed = sessionErrorStatus(err);
    sendJson(res, parsed.status, { error: parsed.message });
    return true;
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new MonitorJournalError(400, "session must be JSON");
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
