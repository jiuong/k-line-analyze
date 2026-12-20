import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchAccount, fetchTick, parseMt5Account } from "../../src/data/fetchAccount.js";
import { Mt5ApiError } from "../../src/data/fetchBars.js";
import { placeOrder } from "../../src/data/fetchTrade.js";

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.MT5_BASE_URL;
});

const accountBody = {
  data: {
    login: 1610136011,
    name: "ZZ JJ",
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
};

describe("fetchAccount", () => {
  it("reads the account envelope", async () => {
    process.env.MT5_BASE_URL = "http://127.0.0.1:8000/api/v1";
    const fetchImpl = vi.fn(async (url: string | URL) => {
      expect(String(url)).toBe("http://127.0.0.1:8000/api/v1/account");
      return new Response(JSON.stringify(accountBody), { status: 200 });
    });
    const account = await fetchAccount({ fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(account).toMatchObject({
      login: 1610136011,
      server: "STARTRADERFinancial-Demo",
      balance: 10000,
      equity: 10050,
      tradeModeName: "demo",
    });
  });

  it("maps demo when trade_mode_name is absent", () => {
    expect(parseMt5Account({ ...accountBody.data, trade_mode_name: undefined }).tradeModeName).toBe("demo");
  });

  it("propagates MT5 errors, including FastAPI detail envelopes", async () => {
    process.env.MT5_BASE_URL = "http://127.0.0.1:8000/api/v1";
    const fetchImpl = vi.fn(async () => {
      return new Response(JSON.stringify({ detail: { error: { code: "MT5_NOT_CONNECTED", message: "down" } } }), {
        status: 503,
      });
    });
    await expect(fetchAccount({ fetchImpl: fetchImpl as unknown as typeof fetch })).rejects.toMatchObject({
      code: "MT5_NOT_CONNECTED",
      status: 503,
    } satisfies Partial<Mt5ApiError>);
  });
});

describe("fetchTick", () => {
  it("reads bid and ask", async () => {
    process.env.MT5_BASE_URL = "http://127.0.0.1:8000/api/v1";
    const fetchImpl = vi.fn(async (url: string | URL) => {
      expect(String(url)).toBe("http://127.0.0.1:8000/api/v1/symbols/XAUUSD/tick");
      return new Response(JSON.stringify({ data: { bid: 3658.1, ask: 3658.3 }, meta: {} }), { status: 200 });
    });
    await expect(fetchTick("XAUUSD", { fetchImpl: fetchImpl as unknown as typeof fetch })).resolves.toEqual({
      bid: 3658.1,
      ask: 3658.3,
    });
  });

  it("keeps the tick time when MT5 sends it", async () => {
    process.env.MT5_BASE_URL = "http://127.0.0.1:8000/api/v1";
    const fetchImpl = vi.fn(async () => {
      return new Response(JSON.stringify({ data: { time: 1_704_067_200, bid: 3658.1, ask: 3658.3 }, meta: {} }), {
        status: 200,
      });
    });
    await expect(fetchTick("XAUUSD", { fetchImpl: fetchImpl as unknown as typeof fetch })).resolves.toEqual({
      time: 1_704_067_200,
      bid: 3658.1,
      ask: 3658.3,
    });
  });
});

describe("placeOrder", () => {
  it("posts a pending stop", async () => {
    process.env.MT5_BASE_URL = "http://127.0.0.1:8000/api/v1";
    const fetchImpl = vi.fn(async (url: string | URL, init?: RequestInit) => {
      expect(String(url)).toBe("http://127.0.0.1:8000/api/v1/orders");
      expect(init?.method).toBe("POST");
      expect(JSON.parse(String(init?.body))).toMatchObject({ type: "buy_stop", price: 2650 });
      return new Response(JSON.stringify({ data: { retcode: 10009, deal: 0, order: 9, volume: 0.01, price: 2650, comment: "" } }), {
        status: 200,
      });
    });
    const result = await placeOrder(
      { symbol: "XAUUSD", type: "buy_stop", volume: 0.01, price: 2650, sl: 2640, tp: 2670, magic: 1 },
      { fetchImpl: fetchImpl as unknown as typeof fetch },
    );
    expect(result.order).toBe(9);
  });
});
