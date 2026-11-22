export type ScoreRangeDraft = {
  from: string;
  to: string;
};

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
