import { EventEmitter } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { handleMonitorHttp } from "../../src/page/monitorMiddleware.js";
import { monitorJournalPath } from "../../src/page/monitorStore.js";

const previousClose = vi.fn(async () => undefined);

vi.mock("../../src/page/monitorSessions.js", () => ({
  createLiveMonitorHub: () => ({
    close: async () => undefined,
    list: () => [],
    snapshot: () => ({ sessions: [] }),
    subscribe: () => () => undefined,
  }),
}));

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function tempRoot(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), "monitor-journal-"));
  roots.push(root);
  return root;
}

function mockRes() {
  let body = "";
  const res = {
    statusCode: 0,
    setHeader: vi.fn(),
    end: vi.fn((chunk?: string) => {
      body = chunk ?? "";
    }),
    json() {
      return JSON.parse(body) as {
        error?: string;
        trades?: unknown[];
        deleted?: string[];
        symbol?: string;
      };
    },
  };
  return res;
}

function request(url: string, method: string): IncomingMessage {
  const req = new EventEmitter() as IncomingMessage;
  req.url = url;
  req.method = method;
  return req;
}

const journal = {
  trades: [
    {
      functionId: "measureSecondEntry",
      trade: {
        basis: "high1",
        direction: "up",
        signalTime: "2024-01-02T00:00:00Z",
        signalPrice: 10,
        entry: 10,
        stop: 8,
        target: 14,
        risk: 2,
        reward: 4,
        rewardRisk: 2,
        maxRewardRisk: null,
        outcome: "open",
        range: { start: "2024-01-02T00:00:00Z" },
        activeStop: 9,
        activeTarget: 14,
        remainingSize: 1,
      },
    },
  ],
  deleted: [],
};

describe("handleMonitorHttp", () => {
  it("returns the MT5 account", async () => {
    process.env.MT5_BASE_URL = "http://127.0.0.1:8000/api/v1";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            data: {
              login: 1610136011,
              name: "demo",
              server: "STARTRADERFinancial-Demo",
              balance: 10000,
              equity: 10050,
              leverage: 100,
              currency: "USD",
              trade_mode: 0,
              trade_mode_name: "demo",
              trade_allowed: true,
            },
            meta: {},
          }),
          { status: 200 },
        ),
      ),
    );
    const res = mockRes();
    await handleMonitorHttp(request("/api/monitor/account", "GET"), res as unknown as ServerResponse);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ login: 1610136011, server: "STARTRADERFinancial-Demo", balance: 10000 });
    vi.unstubAllGlobals();
    delete process.env.MT5_BASE_URL;
  });

  it("ignores other paths", async () => {
    const res = mockRes();
    const handled = await handleMonitorHttp(
      request("/api/bars", "GET"),
      res as unknown as ServerResponse,
    );
    expect(handled).toBe(false);
  });

  it("returns an empty journal when the file is missing", async () => {
    const root = await tempRoot();
    const res = mockRes();
    await handleMonitorHttp(
      request("/api/monitor/journal?symbol=XAUUSD&timeframe=M5", "GET"),
      res as unknown as ServerResponse,
      root,
    );
    expect(res.statusCode).toBe(200);
    expect(res.json().trades).toEqual([]);
    expect(res.json().symbol).toBe("XAUUSD");
  });

  it("writes a journal and reads it back", async () => {
    const root = await tempRoot();
    const put = mockRes();
    const req = request("/api/monitor/journal?symbol=XAUUSD&timeframe=M5", "PUT");
    const pending = handleMonitorHttp(req, put as unknown as ServerResponse, root);
    req.emit("data", Buffer.from(JSON.stringify(journal)));
    req.emit("end");
    await pending;
    expect(put.statusCode).toBe(200);
    expect(put.json().trades).toHaveLength(1);

    const got = mockRes();
    await handleMonitorHttp(
      request("/api/monitor/journal?symbol=XAUUSD&timeframe=M5", "GET"),
      got as unknown as ServerResponse,
      root,
    );
    expect(got.statusCode).toBe(200);
    expect(got.json().deleted).toEqual([]);
    const saved = JSON.parse(await readFile(monitorJournalPath("XAUUSD", "M5", root), "utf8")) as {
      trades: { key: string }[];
    };
    expect(saved.trades[0]?.key).toBe("measureSecondEntry|high1|2024-01-02T00:00:00Z|up");
  });

  it("rejects a corrupt file without replacing it", async () => {
    const root = await tempRoot();
    const file = monitorJournalPath("XAUUSD", "M5", root);
    await writeFile(file, "{", "utf8");
    const res = mockRes();
    await handleMonitorHttp(
      request("/api/monitor/journal?symbol=XAUUSD&timeframe=M5", "GET"),
      res as unknown as ServerResponse,
      root,
    );
    expect(res.statusCode).toBe(500);
    expect(await readFile(file, "utf8")).toBe("{");
  });

  it("closes the monitor hub left by the previous module load", async () => {
    (globalThis as { __klineAnalyzeMonitorHub?: { close: () => Promise<void> } }).__klineAnalyzeMonitorHub = {
      close: previousClose,
    };
    const res = mockRes();
    await handleMonitorHttp(
      request("/api/monitor/sessions", "GET"),
      res as unknown as ServerResponse,
      await tempRoot(),
    );
    expect(previousClose).toHaveBeenCalledOnce();
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ sessions: [] });
  });

  it("rejects a body that is not JSON", async () => {
    const root = await tempRoot();
    const res = mockRes();
    const req = request("/api/monitor/journal?symbol=XAUUSD&timeframe=M5", "PUT");
    const pending = handleMonitorHttp(req, res as unknown as ServerResponse, root);
    req.emit("data", Buffer.from("{"));
    req.emit("end");
    await pending;
    expect(res.statusCode).toBe(400);
  });
});
