import { isTimeFrame, type TimeFrame } from "../types/bars.js";

export type EntryRegime = "bull_trend" | "bear_trend" | "trading_range" | "unclear";

export type PriceLocation = "near_high" | "near_low" | "middle";

export type LocationMatch = PriceLocation | "away_from_high" | "away_from_low";

export type SetupFamily = "trend" | "range" | "none";

export type SetupId =
  | "second_entry"
  | "failed_breakout"
  | "breakout_pullback"
  | "wedge"
  | "major_trend_reversal"
  | "double_top_bottom";

export type TradeDirection = "long" | "short" | "either";

export type EntryStrategyRule = {
  id: string;
  regime: Exclude<EntryRegime, "unclear">;
  location: LocationMatch;
  family: SetupFamily;
  setups: SetupId[];
  direction: TradeDirection;
};

export type EntryStrategyConfig = {
  higherTimeframe: TimeFrame;
  entryTimeframe: TimeFrame;
  nearRatio: number;
  preferRangeOverTrend: boolean;
  ignoreMinorTrend: boolean;
  swingSpan?: number;
  rules: EntryStrategyRule[];
};

const SETUP_IDS = new Set<SetupId>([
  "second_entry",
  "failed_breakout",
  "breakout_pullback",
  "wedge",
  "major_trend_reversal",
  "double_top_bottom",
]);

const REGIMES = new Set<EntryStrategyRule["regime"]>([
  "bull_trend",
  "bear_trend",
  "trading_range",
]);

const LOCATIONS = new Set<LocationMatch>([
  "near_high",
  "near_low",
  "middle",
  "away_from_high",
  "away_from_low",
]);

const FAMILIES = new Set<SetupFamily>(["trend", "range", "none"]);

const DIRECTIONS = new Set<TradeDirection>(["long", "short", "either"]);

export const defaultEntryStrategyConfig: EntryStrategyConfig = {
  higherTimeframe: "H1",
  entryTimeframe: "M5",
  nearRatio: 0.25,
  preferRangeOverTrend: true,
  ignoreMinorTrend: true,
  rules: [
    {
      id: "bull-away-high",
      regime: "bull_trend",
      location: "away_from_high",
      family: "trend",
      setups: ["second_entry", "breakout_pullback"],
      direction: "long",
    },
    {
      id: "bull-near-high",
      regime: "bull_trend",
      location: "near_high",
      family: "range",
      setups: ["failed_breakout", "double_top_bottom", "wedge"],
      direction: "short",
    },
    {
      id: "bear-away-low",
      regime: "bear_trend",
      location: "away_from_low",
      family: "trend",
      setups: ["second_entry", "breakout_pullback"],
      direction: "short",
    },
    {
      id: "bear-near-low",
      regime: "bear_trend",
      location: "near_low",
      family: "range",
      setups: ["failed_breakout", "double_top_bottom", "wedge"],
      direction: "long",
    },
    {
      id: "range-near-high",
      regime: "trading_range",
      location: "near_high",
      family: "range",
      setups: ["failed_breakout", "double_top_bottom", "wedge"],
      direction: "short",
    },
    {
      id: "range-near-low",
      regime: "trading_range",
      location: "near_low",
      family: "range",
      setups: ["failed_breakout", "double_top_bottom", "wedge"],
      direction: "long",
    },
    {
      id: "range-middle",
      regime: "trading_range",
      location: "middle",
      family: "none",
      setups: [],
      direction: "either",
    },
  ],
};

export function resolveEntryStrategyConfig(
  config?: Partial<EntryStrategyConfig>,
): EntryStrategyConfig {
  if (config !== undefined && (typeof config !== "object" || config === null || Array.isArray(config))) {
    throw new TypeError("selectEntrySetups: config must be an object");
  }
  const resolved: EntryStrategyConfig = {
    ...defaultEntryStrategyConfig,
    ...config,
    rules: config?.rules ?? defaultEntryStrategyConfig.rules,
  };
  assertConfig(resolved);
  return resolved;
}

function assertConfig(config: EntryStrategyConfig): void {
  if (!isTimeFrame(config.higherTimeframe) || !isTimeFrame(config.entryTimeframe)) {
    throw new TypeError("selectEntrySetups: timeframes must be TimeFrame values");
  }
  if (!Number.isFinite(config.nearRatio) || config.nearRatio <= 0 || config.nearRatio > 1) {
    throw new TypeError("selectEntrySetups: nearRatio must be a finite number in (0, 1]");
  }
  if (typeof config.preferRangeOverTrend !== "boolean" || typeof config.ignoreMinorTrend !== "boolean") {
    throw new TypeError("selectEntrySetups: preferRangeOverTrend and ignoreMinorTrend must be boolean");
  }
  if (config.swingSpan !== undefined && (!Number.isInteger(config.swingSpan) || config.swingSpan < 1)) {
    throw new TypeError("selectEntrySetups: swingSpan must be an integer >= 1");
  }
  if (!Array.isArray(config.rules)) {
    throw new TypeError("selectEntrySetups: rules must be an array");
  }
  for (const rule of config.rules) assertRule(rule);
}

function assertRule(rule: EntryStrategyRule): void {
  if (typeof rule !== "object" || rule === null) {
    throw new TypeError("selectEntrySetups: each rule must be an object");
  }
  if (typeof rule.id !== "string" || rule.id.length === 0) {
    throw new TypeError("selectEntrySetups: rule id must be a non-empty string");
  }
  if (!REGIMES.has(rule.regime)) {
    throw new TypeError("selectEntrySetups: rule regime is invalid");
  }
  if (!LOCATIONS.has(rule.location)) {
    throw new TypeError("selectEntrySetups: rule location is invalid");
  }
  if (!FAMILIES.has(rule.family)) {
    throw new TypeError("selectEntrySetups: rule family is invalid");
  }
  if (!DIRECTIONS.has(rule.direction)) {
    throw new TypeError("selectEntrySetups: rule direction is invalid");
  }
  if (!Array.isArray(rule.setups)) {
    throw new TypeError("selectEntrySetups: rule setups must be an array");
  }
  for (const id of rule.setups) {
    if (!SETUP_IDS.has(id)) {
      throw new TypeError(`selectEntrySetups: unknown setup "${String(id)}"`);
    }
  }
}
