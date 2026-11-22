export const SCORE_MINUTES = ["00", "15", "30", "45"] as const;

export type ScoreMinute = (typeof SCORE_MINUTES)[number];

export type ScoreTimeParts = {
  date: string;
  hour: string;
  minute: string;
};

export type ScoreRangeDraft = {
  from: string;
  to: string;
};

/** Nearest allowed minute. Does not change the hour. */
export function nearestScoreMinute(minute: number): ScoreMinute {
  const value = ((minute % 60) + 60) % 60;
  let best: ScoreMinute = "00";
  let bestDist = 60;
  for (const option of SCORE_MINUTES) {
    const dist = Math.abs(value - Number(option));
    if (dist < bestDist) {
      best = option;
      bestDist = dist;
    }
  }
  return best;
}

export function splitScoreTime(value: string): ScoreTimeParts {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/.exec(value.trim());
  if (!match) return { date: "", hour: "00", minute: "00" };
  const hour = Number(match[2]);
  return {
    date: match[1] ?? "",
    hour: hour >= 0 && hour <= 23 ? match[2]! : "00",
    minute: nearestScoreMinute(Number(match[3])),
  };
}

/** Empty date stays an empty datetime. Minute must be one of the four options. */
export function joinScoreTime(parts: ScoreTimeParts): string {
  if (!parts.date) return "";
  const hour = /^\d{2}$/.test(parts.hour) && Number(parts.hour) <= 23 ? parts.hour : "00";
  const minute = (SCORE_MINUTES as readonly string[]).includes(parts.minute) ? parts.minute : "00";
  return `${parts.date}T${hour}:${minute}`;
}

export const SCORE_RANGE_STORAGE_KEY = "kline-score-ranges";

/** Keep rows that have a start. A blank end is an open range. */
export function parseScoreRanges(raw: string | null): ScoreRangeDraft[] {
  if (!raw) return [];
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(value)) return [];
  const ranges: ScoreRangeDraft[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const from = (item as { from?: unknown }).from;
    const to = (item as { to?: unknown }).to;
    if (typeof from !== "string" || from === "") continue;
    ranges.push({ from, to: typeof to === "string" ? to : "" });
  }
  return ranges;
}

export function serializeScoreRanges(ranges: readonly ScoreRangeDraft[]): string {
  return JSON.stringify(ranges.map((range) => ({ from: range.from, to: range.to })));
}
