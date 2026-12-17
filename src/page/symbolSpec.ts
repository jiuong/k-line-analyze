/** Margin leverage for every symbol. Not a session setting. */
export const ACCOUNT_LEVERAGE = 50;

export type SymbolContract = {
  contractSize: number;
  minLot: number;
};

export type SymbolSpec = SymbolContract & {
  code: string;
};

type CatalogSymbol = {
  code: string;
  contractSize?: number;
  minLot?: number;
};

/** `XAUUSD+` and `XAUUSD.m` both match the catalog code `XAUUSD`. */
export function catalogCode(symbol: string): string {
  const trimmed = symbol.trim().toUpperCase();
  const cut = trimmed.search(/[^A-Z0-9]/);
  return cut === -1 ? trimmed : trimmed.slice(0, cut);
}

/** USD is the base currency, so a 1.0 price move is not 1 account-currency unit. */
export function isUsdBasePair(symbol: string): boolean {
  return /^USD[A-Z]{3}$/.test(catalogCode(symbol));
}

export function specFromCatalog(
  symbols: readonly CatalogSymbol[],
  symbol: string,
): SymbolSpec | null {
  const code = catalogCode(symbol);
  const match = symbols.find((item) => item.code.toUpperCase() === code);
  if (!match || match.contractSize === undefined || match.minLot === undefined) return null;
  return { code: match.code, contractSize: match.contractSize, minLot: match.minLot };
}

/**
 * Standard lots so the initial stop loses at most `equity * maxRiskRatio`,
 * and required margin at {@link ACCOUNT_LEVERAGE} does not exceed equity.
 * Lots are floored to `minLot`. Null when that lot is below `minLot`.
 */
export function lotsForRisk(input: {
  equity: number;
  maxRiskRatio: number;
  priceRisk: number;
  entry: number;
  symbol: string;
  contract: SymbolContract;
}): { lots: number; quotePerPoint: number } | null {
  const { equity, maxRiskRatio, priceRisk, entry, contract } = input;
  if (!(equity > 0) || !(maxRiskRatio > 0) || !(priceRisk > 0) || !(entry > 0)) return null;
  if (!(contract.contractSize > 0) || !(contract.minLot > 0)) return null;
  const usdBase = isUsdBasePair(input.symbol);
  const quotePerPoint = usdBase ? contract.contractSize / entry : contract.contractSize;
  if (!(quotePerPoint > 0)) return null;
  const riskLots = (equity * maxRiskRatio) / (priceRisk * quotePerPoint);
  const maxLots = usdBase
    ? (equity * ACCOUNT_LEVERAGE) / contract.contractSize
    : (equity * ACCOUNT_LEVERAGE) / (contract.contractSize * entry);
  if (!(maxLots > 0)) return null;
  const lots = floorToStep(Math.min(riskLots, maxLots), contract.minLot);
  if (!(lots >= contract.minLot)) return null;
  return { lots, quotePerPoint };
}

function floorToStep(value: number, step: number): number {
  const steps = Math.floor((value + step * 1e-9) / step);
  if (steps <= 0) return 0;
  const digits = decimalPlaces(step);
  return Number((steps * step).toFixed(digits));
}

function decimalPlaces(step: number): number {
  const text = step.toString();
  if (text.includes("e") || text.includes("E")) return 8;
  const dot = text.indexOf(".");
  return dot === -1 ? 0 : Math.min(8, text.length - dot - 1);
}
