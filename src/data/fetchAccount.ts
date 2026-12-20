import { mt5Json, type Mt5JsonOptions } from "./mt5Json.js";

export type Mt5Account = {
  login: number;
  name: string;
  server: string;
  balance: number;
  equity: number;
  leverage: number;
  currency: string;
  tradeMode: number;
  tradeModeName: string;
  tradeAllowed: boolean;
};

export type Mt5SymbolTrade = {
  name: string;
  volumeMin: number;
  volumeStep: number;
  volumeMax: number;
};

export type Mt5Tick = {
  bid: number;
  ask: number;
  time?: number;
};

function finite(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TypeError(`MT5 account ${field} is invalid`);
  }
  return value;
}

function text(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new TypeError(`MT5 account ${field} is invalid`);
  }
  return value;
}

export function parseMt5Account(value: unknown): Mt5Account {
  if (!value || typeof value !== "object") throw new TypeError("MT5 account is invalid");
  const row = value as Record<string, unknown>;
  const tradeMode = finite(row.trade_mode, "trade_mode");
  const tradeModeName =
    typeof row.trade_mode_name === "string" && row.trade_mode_name !== ""
      ? row.trade_mode_name
      : tradeMode === 0
        ? "demo"
        : tradeMode === 1
          ? "contest"
          : "real";
  return {
    login: finite(row.login, "login"),
    name: typeof row.name === "string" ? row.name : "",
    server: text(row.server, "server"),
    balance: finite(row.balance, "balance"),
    equity: finite(row.equity, "equity"),
    leverage: finite(row.leverage, "leverage"),
    currency: typeof row.currency === "string" ? row.currency : "",
    tradeMode,
    tradeModeName,
    tradeAllowed: row.trade_allowed === true,
  };
}

export async function fetchAccount(options: Mt5JsonOptions = {}): Promise<Mt5Account> {
  const { data } = await mt5Json<unknown>("/account", options);
  return parseMt5Account(data);
}

export async function fetchSymbolTrade(
  symbol: string,
  options: Mt5JsonOptions = {},
): Promise<Mt5SymbolTrade> {
  const { data } = await mt5Json<Record<string, unknown>>(
    `/symbols/${encodeURIComponent(symbol)}`,
    options,
  );
  const volumeMin = finite(data.volume_min, "volume_min");
  const volumeStep = finite(data.volume_step, "volume_step");
  const volumeMax = finite(data.volume_max, "volume_max");
  const name = typeof data.name === "string" ? data.name : symbol;
  return { name, volumeMin, volumeStep, volumeMax };
}

export async function fetchTick(symbol: string, options: Mt5JsonOptions = {}): Promise<Mt5Tick> {
  const { data } = await mt5Json<Record<string, unknown>>(
    `/symbols/${encodeURIComponent(symbol)}/tick`,
    options,
  );
  const tick: Mt5Tick = { bid: finite(data.bid, "bid"), ask: finite(data.ask, "ask") };
  if (typeof data.time === "number" && Number.isFinite(data.time)) tick.time = data.time;
  return tick;
}
