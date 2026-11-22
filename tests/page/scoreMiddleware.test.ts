import { EventEmitter } from "node:events";
import type { IncomingMessage, ServerResponse } from "node:http";
import { describe, expect, it, vi } from "vitest";
import { clearScoreJobs } from "../../src/page/scoreLaunch.js";
import { handleScoreHttp, type ScoreLauncher } from "../../src/page/scoreMiddleware.js";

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
        id?: string;
        error?: string;
        status?: string;
        rows?: { symbol: string }[];
        total?: number;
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

const payload = {
  symbols: ["EURUSD"],
  timeframes: ["H1"],
  ranges: [{ from: 1_700_000_000 }],
  functions: [{ id: "measureSecondEntry", target: "TP2" }],
  overlap: { partial: true, nested: false, outer: false },
};

describe("handleScoreHttp", () => {
  it("ignores other paths", async () => {
    const res = mockRes();
    const handled = await handleScoreHttp(
      request("/api/bars", "GET"),
      res as unknown as ServerResponse,
    );
    expect(handled).toBe(false);
  });

  it("rejects a bad body before launching", async () => {
    clearScoreJobs();
    const launch = vi.fn<ScoreLauncher>();
    const res = mockRes();
    const req = request("/api/score", "POST");
    const pending = handleScoreHttp(req, res as unknown as ServerResponse, launch);
    req.emit("data", Buffer.from("{"));
    req.emit("end");
    await pending;
    expect(res.statusCode).toBe(400);
    expect(launch).not.toHaveBeenCalled();
  });

  it("starts a job and returns its rows", async () => {
    clearScoreJobs();
    const launch: ScoreLauncher = (_request, job) => {
      job.rows.push({
        symbol: "EURUSD",
        timeframe: "H1",
        from: 1_700_000_000,
        to: null,
        functionId: "measureSecondEntry",
        functionLabel: "Second entry",
        winRate: 0.5,
        avgPayoffRatio: 2,
        expectancy: 0,
        count: 1,
        wins: 1,
        losses: 0,
        open: 0,
        unfilled: 0,
      });
      job.status = "done";
    };
    const created = mockRes();
    const req = request("/api/score", "POST");
    const pending = handleScoreHttp(req, created as unknown as ServerResponse, launch);
    req.emit("data", Buffer.from(JSON.stringify(payload)));
    req.emit("end");
    await pending;
    expect(created.statusCode).toBe(202);
    const id = created.json().id;
    expect(id).toBeTruthy();

    const fetched = mockRes();
    await handleScoreHttp(
      request(`/api/score/${id}`, "GET"),
      fetched as unknown as ServerResponse,
      launch,
    );
    expect(fetched.statusCode).toBe(200);
    expect(fetched.json().status).toBe("done");
    expect(fetched.json().total).toBe(1);
    expect(fetched.json().rows?.[0]?.symbol).toBe("EURUSD");
  });

  it("cancels a running job", async () => {
    clearScoreJobs();
    const launch: ScoreLauncher = () => {};
    const created = mockRes();
    const req = request("/api/score", "POST");
    const pending = handleScoreHttp(req, created as unknown as ServerResponse, launch);
    req.emit("data", Buffer.from(JSON.stringify(payload)));
    req.emit("end");
    await pending;
    const id = created.json().id!;

    const cancelled = mockRes();
    await handleScoreHttp(
      request(`/api/score/${id}`, "DELETE"),
      cancelled as unknown as ServerResponse,
    );
    expect(cancelled.statusCode).toBe(200);
    expect(cancelled.json().status).toBe("cancelled");

    const fetched = mockRes();
    await handleScoreHttp(
      request(`/api/score/${id}`, "GET"),
      fetched as unknown as ServerResponse,
    );
    expect(fetched.json().status).toBe("cancelled");
  });

  it("404s an unknown job", async () => {
    const res = mockRes();
    await handleScoreHttp(
      request("/api/score/00000000-0000-0000-0000-000000000000", "GET"),
      res as unknown as ServerResponse,
    );
    expect(res.statusCode).toBe(404);
  });
});
