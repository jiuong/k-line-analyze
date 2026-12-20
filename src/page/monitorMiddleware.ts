import type { IncomingMessage, ServerResponse } from "node:http";
import { sendJson } from "./sendJson.js";
import {
  MonitorJournalError,
  assertMonitorName,
  parseMonitorBody,
} from "./monitorJournal.js";
import {
  parseMonitorDelete,
  parseMonitorPatch,
  parseMonitorSession,
  parseMonitorSessionId,
  sessionErrorStatus,
} from "./monitorRunner.js";
import { createLiveMonitorHub, type MonitorSessionHub } from "./monitorSessions.js";
import { readMonitorJournal, writeMonitorJournal } from "./monitorStore.js";
import { fetchAccount } from "../data/fetchAccount.js";

export type MonitorHttpOptions = {
  storeRoot?: string;
  hub?: MonitorSessionHub;
};

const HUB_KEY = "__klineAnalyzeMonitorHub";

type HubGlobal = typeof globalThis & {
  [HUB_KEY]?: MonitorSessionHub;
};

let sharedHub: MonitorSessionHub | undefined;
let hubReady: Promise<MonitorSessionHub> | undefined;

async function liveHub(storeRoot?: string): Promise<MonitorSessionHub> {
  if (sharedHub) return sharedHub;
  if (!hubReady) hubReady = openSharedHub(storeRoot);
  return hubReady;
}

async function openSharedHub(storeRoot?: string): Promise<MonitorSessionHub> {
  const slot = globalThis as HubGlobal;
  const previous = slot[HUB_KEY];
  if (previous) {
    await previous.close();
    slot[HUB_KEY] = undefined;
  }
  const hub = createLiveMonitorHub(storeRoot);
  slot[HUB_KEY] = hub;
  sharedHub = hub;
  return hub;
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
  const sessionPath =
    url.pathname === "/api/monitor/account" ||
    url.pathname === "/api/monitor/stream" ||
    url.pathname === "/api/monitor/sessions" ||
    url.pathname.startsWith("/api/monitor/sessions/") ||
    url.pathname === "/api/monitor/session" ||
    url.pathname === "/api/monitor/session/delete" ||
    url.pathname === "/api/monitor/session/resume";
  if (sessionPath) {
    if (url.pathname === "/api/monitor/account") return handleAccount(req, res);
    const hub = options.hub ?? (await liveHub(options.storeRoot));
    if (url.pathname === "/api/monitor/stream") return streamMonitor(req, res, hub);
    if (url.pathname.startsWith("/api/monitor/sessions/") && req.method === "DELETE") {
      return deleteMonitorSession(res, url.pathname, hub);
    }
    if (url.pathname === "/api/monitor/sessions" || url.pathname.startsWith("/api/monitor/sessions/")) {
      return await handleSessionRead(req, res, url.pathname, hub);
    }
    return handleSession(req, res, url, hub);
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

async function handleAccount(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  if (req.method !== "GET") {
    sendJson(res, 405, { error: "method not allowed" });
    return true;
  }
  try {
    sendJson(res, 200, await fetchAccount());
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    sendJson(res, 503, { error: message });
  }
  return true;
}

function streamMonitor(req: IncomingMessage, res: ServerResponse, hub: MonitorSessionHub): boolean {
  if (req.method !== "GET") {
    sendJson(res, 405, { error: "method not allowed" });
    return true;
  }
  res.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache",
    connection: "keep-alive",
  });
  const send = () => {
    res.write(`data: ${JSON.stringify(hub.snapshot())}\n\n`);
  };
  send();
  const unsubscribe = hub.subscribe(send);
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

async function deleteMonitorSession(
  res: ServerResponse,
  pathname: string,
  hub: MonitorSessionHub,
): Promise<boolean> {
  try {
    const id = parseMonitorSessionId(decodeURIComponent(pathname.slice("/api/monitor/sessions/".length)));
    await hub.remove(id);
    sendJson(res, 200, { ok: true });
  } catch (err) {
    const parsed = sessionErrorStatus(err);
    sendJson(res, parsed.status, { error: parsed.message });
  }
  return true;
}

async function handleSessionRead(
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string,
  hub: MonitorSessionHub,
): Promise<boolean> {
  if (req.method !== "GET") {
    sendJson(res, 405, { error: "method not allowed" });
    return true;
  }
  try {
    if (pathname === "/api/monitor/sessions") {
      sendJson(res, 200, { sessions: hub.list() });
      return true;
    }
    const id = parseMonitorSessionId(decodeURIComponent(pathname.slice("/api/monitor/sessions/".length)));
    const detail = await hub.detail(id);
    if (!detail) {
      sendJson(res, 404, { error: "session was not found" });
      return true;
    }
    sendJson(res, 200, detail);
    return true;
  } catch (err) {
    const parsed = sessionErrorStatus(err);
    sendJson(res, parsed.status, { error: parsed.message });
    return true;
  }
}

async function handleSession(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  hub: MonitorSessionHub,
): Promise<boolean> {
  try {
    if (url.pathname === "/api/monitor/session/resume") {
      if (req.method !== "POST") {
        sendJson(res, 405, { error: "method not allowed" });
        return true;
      }
      const body = parseJson(await readBody(req));
      const id = parseMonitorSessionId(
        body && typeof body === "object" && "id" in body ? (body as { id: unknown }).id : undefined,
      );
      sendJson(res, 200, await hub.resume(id));
      return true;
    }
    if (url.pathname === "/api/monitor/session/delete") {
      if (req.method !== "POST") {
        sendJson(res, 405, { error: "method not allowed" });
        return true;
      }
      const body = parseMonitorDelete(parseJson(await readBody(req)));
      await hub.deleteTrade(body.id, body.key);
      sendJson(res, 200, { ok: true });
      return true;
    }
    if (req.method === "POST") {
      const session = parseMonitorSession(parseJson(await readBody(req)));
      sendJson(res, 200, await hub.start(session));
      return true;
    }
    if (req.method === "PATCH") {
      const next = parseMonitorPatch(parseJson(await readBody(req)));
      hub.update(next.id, next.measureIds, next.options);
      sendJson(res, 200, { running: true });
      return true;
    }
    if (req.method === "DELETE") {
      const id = parseMonitorSessionId(url.searchParams.get("id"));
      await hub.stop(id);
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
