import type { Mt5Account } from "../data/fetchAccount.js";

/** Demo account this monitor is allowed to trade. Password stays in the terminal. */
export const MT5_DEMO_LOGIN = 1610136011;
export const MT5_DEMO_SERVER = "STARTRADERFinancial-Demo";

/** Magic that marks orders from this app. */
export const MONITOR_MAGIC = 534801;

export function expectedDemoLogin(): number {
  const raw = process.env.MT5_DEMO_LOGIN?.trim();
  if (!raw) return MT5_DEMO_LOGIN;
  const value = Number(raw);
  return Number.isInteger(value) ? value : MT5_DEMO_LOGIN;
}

export function expectedDemoServer(): string {
  return process.env.MT5_DEMO_SERVER?.trim() || MT5_DEMO_SERVER;
}

export function assertDemoAccount(account: Mt5Account): void {
  if (account.tradeModeName !== "demo" && account.tradeMode !== 0) {
    throw new Error("MT5 account is not a demo account");
  }
  if (account.login !== expectedDemoLogin() || account.server !== expectedDemoServer()) {
    throw new Error("MT5 account does not match the configured demo login");
  }
  if (!account.tradeAllowed) {
    throw new Error("MT5 account cannot trade");
  }
  if (!(account.balance > 0)) {
    throw new Error("MT5 balance must be greater than 0");
  }
}

export function tradeComment(sessionId: string, key: string): string {
  const compact = `${sessionId.replace(/-/g, "").slice(0, 8)}:${hashKey(key)}`;
  return compact.slice(0, 31);
}

function hashKey(key: string): string {
  let hash = 0;
  for (let i = 0; i < key.length; i += 1) hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  return hash.toString(16);
}
