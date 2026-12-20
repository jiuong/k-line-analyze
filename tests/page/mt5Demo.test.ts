import { describe, expect, it } from "vitest";
import {
  MT5_DEMO_LOGIN,
  MT5_DEMO_SERVER,
  assertDemoAccount,
  tradeComment,
} from "../../src/page/mt5Demo.js";
import type { Mt5Account } from "../../src/data/fetchAccount.js";

const demo: Mt5Account = {
  login: MT5_DEMO_LOGIN,
  name: "demo",
  server: MT5_DEMO_SERVER,
  balance: 10000,
  equity: 10000,
  leverage: 100,
  currency: "USD",
  tradeMode: 0,
  tradeModeName: "demo",
  tradeAllowed: true,
};

describe("mt5Demo", () => {
  it("accepts the configured demo account", () => {
    expect(() => assertDemoAccount(demo)).not.toThrow();
  });

  it("rejects a different demo login or server", () => {
    expect(() => assertDemoAccount({ ...demo, login: 1 })).toThrow(/configured demo login/);
    expect(() => assertDemoAccount({ ...demo, server: "MetaQuotes-Demo" })).toThrow(/configured demo login/);
  });

  it("rejects a real account", () => {
    expect(() => assertDemoAccount({ ...demo, tradeMode: 2, tradeModeName: "real" })).toThrow(/demo/);
  });

  it("keeps the order comment within 31 characters", () => {
    const comment = tradeComment("123e4567-e89b-12d3-a456-426614174000", "measureSecondEntry|high2|2024-01-01T00:00:00Z|up");
    expect(comment.length).toBeLessThanOrEqual(31);
    expect(comment.startsWith("123e4567:")).toBe(true);
  });
});
