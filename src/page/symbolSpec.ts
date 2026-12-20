/** Margin leverage for every symbol. Not a session setting. */
export const ACCOUNT_LEVERAGE = 50;

/**
 * Account currency counted as the margin of one standard lot.
 * Equity 1000 and a 2% cap is 0.02 lots.
 */
export const LOT_MARGIN = 1000;

export type SymbolContract = {
  contractSize: number;
  minLot: number;
  /** Live sessions floor to the MT5 volume step. Paper uses `minLot`. */
  lotStep?: number;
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

/** Standard lots that may be open together. Null when equity or the ratio cannot size. */
export function maxOpenLots(equity: number, maxMarginRatio: number): number | null {
  if (!(equity > 0) || !(maxMarginRatio > 0)) return null;
  return roundLots((equity * maxMarginRatio) / LOT_MARGIN);
}

/**
 * Standard lots so the initial stop loses at most `equity * maxRiskRatio`,
 * and required margin at {@link ACCOUNT_LEVERAGE} does not exceed equity.
 * `lotRoom` further caps total lots (`lots * openUnits`).
 * Lots are floored to `minLot`. Null when that lot is below `minLot`.
 */
export function lotsForRisk(input: {
  equity: number;
  maxRiskRatio: number;
  priceRisk: number;
  entry: number;
  symbol: string;
  contract: SymbolContract;
  /** Most standard lots this fill may use, including units already on it. */
  lotRoom?: number;
  /** Units this fill already holds. Defaults to 1. */
  openUnits?: number;
  /** Paper stays at 50. Live sessions pass the account leverage. */
  leverage?: number;
  /** Floor step. Defaults to `contract.minLot`. */
  lotStep?: number;
}): { lots: number; quotePerPoint: number } | null {
  const { equity, maxRiskRatio, priceRisk, entry, contract } = input;
  const units = input.openUnits ?? 1;
  const leverage = input.leverage ?? ACCOUNT_LEVERAGE;
  const lotStep = input.lotStep ?? contract.minLot;
  if (!(equity > 0) || !(maxRiskRatio > 0) || !(priceRisk > 0) || !(entry > 0) || !(units > 0)) return null;
  if (!(contract.contractSize > 0) || !(contract.minLot > 0) || !(leverage > 0) || !(lotStep > 0)) return null;
  const usdBase = isUsdBasePair(input.symbol);
  const quotePerPoint = usdBase ? contract.contractSize / entry : contract.contractSize;
  if (!(quotePerPoint > 0)) return null;
  const riskLots = (equity * maxRiskRatio) / (priceRisk * quotePerPoint);
  let maxLots = usdBase
    ? (equity * leverage) / contract.contractSize
    : (equity * leverage) / (contract.contractSize * entry);
  if (input.lotRoom !== undefined) {
    const room = roundLots(input.lotRoom);
    if (!(room > 0)) return null;
    maxLots = Math.min(maxLots, room);
  }
  if (!(maxLots > 0)) return null;
  const lots = floorToStep(roundLots(Math.min(riskLots, maxLots / units)), lotStep);
  if (!(lots >= contract.minLot)) return null;
  return { lots, quotePerPoint };
}

function roundLots(value: number): number {
  return Math.round(value * 1e8) / 1e8;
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
