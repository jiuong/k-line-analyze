import { afterEach, describe, expect, it, vi } from "vitest";
import { listDeals } from "../../src/data/fetchTrade.js";

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.MT5_BASE_URL;
});

describe("listDeals", () => {
  it("queries past the broker lead and returns UTC deal times", async () => {
    process.env.MT5_BASE_URL = "http://127.0.0.1:8000/api/v1";
    const utc = Math.floor(Date.now() / 1000);
    const brokerTime = utc + 7200;
    const fetchImpl = vi.fn(async (url: string | URL) => {
      const href = String(url);
      if (href.includes("/tick")) {
        return new Response(JSON.stringify({ data: { time: brokerTime, bid: 1, ask: 1 }, meta: {} }), { status: 200 });
      }
      const parsed = new URL(href);
      expect(parsed.pathname).toBe("/api/v1/deals");
      expect(Number(parsed.searchParams.get("to"))).toBe(utc + 60 + 7200);
      return new Response(
        JSON.stringify({
          data: [
            {
              ticket: 1,
              order: 2,
              time: brokerTime,
              type: "sell",
              entry: 1,
              magic: 534801,
              position_id: 2,
              volume: 0.06,
              price: 10,
              profit: 7.46,
              symbol: "BTCUSD",
              comment: "[tp 10]",
            },
          ],
          meta: {},
        }),
        { status: 200 },
      );
    });
    const deals = await listDeals(
      { from: utc - 60, to: utc + 60, magic: 534801, symbol: "BTCUSD" },
      { fetchImpl: fetchImpl as unknown as typeof fetch },
    );
    expect(deals).toHaveLength(1);
    expect(deals[0]?.time).toBe(utc);
    expect(deals[0]?.profit).toBe(7.46);
  });
});
