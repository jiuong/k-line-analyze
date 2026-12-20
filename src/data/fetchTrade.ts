import { fetchTick } from "./fetchAccount.js";
import { mt5Json, type Mt5JsonOptions } from "./mt5Json.js";
import { serverOffsetSeconds, shiftUnix } from "./serverClock.js";

export type Mt5OrderType = "buy" | "sell" | "buy_limit" | "sell_limit" | "buy_stop" | "sell_stop";

export type Mt5PendingOrder = {
  ticket: number;
  type: string;
  magic: number;
  volume: number;
  price_open: number;
  sl: number;
  tp: number;
  symbol: string;
  comment: string;
};

export type Mt5Position = {
  ticket: number;
  type: string;
  magic: number;
  volume: number;
  price_open: number;
  sl: number;
  tp: number;
  profit: number;
  symbol: string;
  comment: string;
};

export type Mt5Deal = {
  ticket: number;
  order: number;
  time: number;
  type: string;
  entry: number;
  magic: number;
  position_id: number;
  volume: number;
  price: number;
  profit: number;
  symbol: string;
  comment: string;
};

export type Mt5TradeResult = {
  retcode: number;
  deal: number;
  order: number;
  volume: number;
  price: number;
  comment: string;
};

export type PlaceOrderInput = {
  symbol: string;
  type: Mt5OrderType;
  volume: number;
  price?: number;
  sl?: number;
  tp?: number;
  magic?: number;
  comment?: string;
};

export async function listOrders(
  query: { symbol?: string; ticket?: number; magic?: number } = {},
  options: Mt5JsonOptions = {},
): Promise<Mt5PendingOrder[]> {
  const { data } = await mt5Json<Mt5PendingOrder[]>("/orders", { ...options, query });
  return data;
}

export async function placeOrder(input: PlaceOrderInput, options: Mt5JsonOptions = {}): Promise<Mt5TradeResult> {
  const { data } = await mt5Json<Mt5TradeResult>("/orders", { ...options, method: "POST", body: input });
  return data;
}

export async function cancelOrder(ticket: number, options: Mt5JsonOptions = {}): Promise<Mt5TradeResult> {
  const { data } = await mt5Json<Mt5TradeResult>(`/orders/${ticket}`, { ...options, method: "DELETE" });
  return data;
}

export async function listPositions(
  query: { symbol?: string; ticket?: number } = {},
  options: Mt5JsonOptions = {},
): Promise<Mt5Position[]> {
  const { data } = await mt5Json<Mt5Position[]>("/positions", { ...options, query });
  return data;
}

export async function modifyPosition(
  ticket: number,
  stops: { sl?: number; tp?: number },
  options: Mt5JsonOptions = {},
): Promise<Mt5TradeResult> {
  const { data } = await mt5Json<Mt5TradeResult>(`/positions/${ticket}`, {
    ...options,
    method: "PATCH",
    body: stops,
  });
  return data;
}

export async function closePosition(
  ticket: number,
  volume?: number,
  options: Mt5JsonOptions = {},
): Promise<Mt5TradeResult> {
  const { data } = await mt5Json<Mt5TradeResult>(`/positions/${ticket}/close`, {
    ...options,
    method: "POST",
    body: volume === undefined ? {} : { volume },
  });
  return data;
}

export async function listDeals(
  query: { from: number; to: number; magic?: number; symbol?: string },
  options: Mt5JsonOptions = {},
): Promise<Mt5Deal[]> {
  const offset = await dealClockOffset(query.symbol, options);
  const { data } = await mt5Json<Mt5Deal[]>("/deals", {
    ...options,
    query: {
      from: query.from,
      to: query.to + Math.max(0, offset),
      magic: query.magic,
    },
  });
  if (offset === 0) return data;
  return data.map((deal) => ({ ...deal, time: shiftUnix(deal.time, offset) }));
}

async function dealClockOffset(symbol: string | undefined, options: Mt5JsonOptions): Promise<number> {
  try {
    const tick = await fetchTick(symbol ?? "BTCUSD", options);
    if (tick.time === undefined) return 0;
    return serverOffsetSeconds(tick.time, Math.floor(Date.now() / 1000));
  } catch {
    return 0;
  }
}

export async function flattenMagic(magic: number, options: Mt5JsonOptions = {}): Promise<unknown> {
  const { data } = await mt5Json<unknown>("/trade/flatten", {
    ...options,
    method: "POST",
    body: { magic },
  });
  return data;
}
