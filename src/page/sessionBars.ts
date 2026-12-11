import type { Bar } from "../types/bars.js";
import { toUnixSeconds } from "../utils/time.js";

/** Keep bars already in the session. Incoming bars replace the same open time. */
export function mergeSessionBars(previous: readonly Bar[], incoming: readonly Bar[]): Bar[] {
  if (previous.length === 0) return incoming.map(copyBar);
  const byTime = new Map<number, Bar>();
  for (const bar of previous) {
    if (Number.isFinite(bar.time)) byTime.set(bar.time, copyBar(bar));
  }
  for (const bar of incoming) {
    if (Number.isFinite(bar.time)) byTime.set(bar.time, copyBar(bar));
  }
  return [...byTime.values()].sort((left, right) => left.time - right.time);
}

export type ClosedScanKey = {
  count: number;
  lastTime: number | undefined;
  options: string;
};

/** Identity of a closed-bar scan. Unchanged inputs skip `runReview`. */
export function closedScanKey(closed: readonly Bar[], options: string): ClosedScanKey {
  const last = closed[closed.length - 1];
  return {
    count: closed.length,
    lastTime: last?.time,
    options,
  };
}

export function closedScanChanged(
  previous: ClosedScanKey | undefined,
  next: ClosedScanKey,
): boolean {
  if (previous === undefined) return true;
  return (
    previous.count !== next.count ||
    previous.lastTime !== next.lastTime ||
    previous.options !== next.options
  );
}

/** Earliest journal mark, preferring `range.start` over `signalTime`. */
export function earliestMarkUnix(
  trades: readonly { trade: { signalTime: string; range: { start: string } } }[],
): number | undefined {
  let earliest: number | undefined;
  for (const row of trades) {
    const stamp = row.trade.range.start !== "" ? row.trade.range.start : row.trade.signalTime;
    const unix = toUnixSeconds(stamp);
    if (earliest === undefined || unix < earliest) earliest = unix;
  }
  return earliest;
}

function copyBar(bar: Bar): Bar {
  return { ...bar };
}
