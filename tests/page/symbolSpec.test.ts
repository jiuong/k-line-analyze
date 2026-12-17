import { describe, expect, it } from "vitest";
import { lotsForRisk, specFromCatalog } from "../../src/page/symbolSpec.js";

const gold = { contractSize: 100, minLot: 0.01 };
const yen = { contractSize: 100_000, minLot: 0.01 };

describe("lotsForRisk", () => {
  it("converts a gold stop into standard lots", () => {
    expect(
      lotsForRisk({
        equity: 1000,
        maxRiskRatio: 0.04,
        priceRisk: 8,
        entry: 3630,
        symbol: "XAUUSD",
        contract: gold,
      }),
    ).toEqual({ lots: 0.05, quotePerPoint: 100 });
  });

  it("floors to the minimum lot", () => {
    expect(
      lotsForRisk({
        equity: 1000,
        maxRiskRatio: 0.04,
        priceRisk: 7.63,
        entry: 3633.26,
        symbol: "XAUUSD+",
        contract: gold,
      })?.lots,
    ).toBe(0.05);
  });

  it("caps lots so 50:1 margin stays within equity", () => {
    const sized = lotsForRisk({
      equity: 1000,
      maxRiskRatio: 0.04,
      priceRisk: 0.1,
      entry: 2000,
      symbol: "XAUUSD",
      contract: gold,
    });
    expect(sized).toEqual({ lots: 0.25, quotePerPoint: 100 });
  });

  it("does not open when the floored lot is below the minimum", () => {
    expect(
      lotsForRisk({
        equity: 10,
        maxRiskRatio: 0.04,
        priceRisk: 8,
        entry: 3630,
        symbol: "XAUUSD",
        contract: gold,
      }),
    ).toBeNull();
  });

  it("prices a dollar-base pair from contract size over the entry", () => {
    const sized = lotsForRisk({
      equity: 1000,
      maxRiskRatio: 0.04,
      priceRisk: 0.5,
      entry: 150,
      symbol: "USDJPY",
      contract: yen,
    });
    expect(sized?.lots).toBe(0.12);
    expect(sized?.quotePerPoint).toBeCloseTo(100_000 / 150);
    expect(0.5 * (sized?.lots ?? 0) * (sized?.quotePerPoint ?? 0)).toBeCloseTo(40);
  });
});

describe("specFromCatalog", () => {
  it("matches a broker suffix to the catalog code", () => {
    expect(
      specFromCatalog([{ code: "XAUUSD", contractSize: 100, minLot: 0.01 }], "XAUUSD+"),
    ).toEqual({ code: "XAUUSD", contractSize: 100, minLot: 0.01 });
  });

  it("returns null when the symbol has no lot spec", () => {
    expect(specFromCatalog([{ code: "EURUSD" }], "EURUSD")).toBeNull();
  });
});
