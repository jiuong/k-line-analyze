import { describe, expect, it } from "vitest";
import { serverOffsetSeconds, shiftUnix } from "../../src/data/serverClock.js";

describe("serverClock", () => {
  it("snaps a two-hour broker lead", () => {
    expect(serverOffsetSeconds(1_000_000 + 7199, 1_000_000)).toBe(7200);
  });

  it("ignores a short skew", () => {
    expect(serverOffsetSeconds(1_000_030, 1_000_000)).toBe(0);
  });

  it("subtracts the broker lead from unix seconds", () => {
    expect(shiftUnix(7210, 7200)).toBe(10);
  });
});
