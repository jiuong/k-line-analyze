export const TAKE_PROFIT_NAMES = ["TP1", "TP2", "TP3"] as const;

export type TakeProfitName = (typeof TAKE_PROFIT_NAMES)[number];

export function isTakeProfitName(value: string): value is TakeProfitName {
  return (TAKE_PROFIT_NAMES as readonly string[]).includes(value);
}
