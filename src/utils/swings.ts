import type { Bar } from "../types/bars.js";

export type SwingKind = "high" | "low";

/** One confirmed pivot. `price` is the bar high or the bar low. */
export type Swing = {
  kind: SwingKind;
  index: number;
  price: number;
};

/**
 * Swing highs and lows. A high is strictly above the `span` bars on its left
 * and at or above the `span` bars on its right. A low is strictly below the
 * left bars and at or below the right bars. Consecutive same-kind swings
 * collapse to the more extreme price; a tie keeps the earlier swing.
 */
export function findSwings(bars: readonly Bar[], span = 2): Swing[] {
  assertSpan(span);
  const found: Swing[] = [];
  for (let i = span; i < bars.length - span; i++) {
    const bar = bars[i];
    if (!bar) continue;
    pushRaw(found, bars, i, span);
  }
  return collapseAdjacent(found);
}

/** Growing prefix. A new bar confirms only index `length - 1 - span`. */
export type SwingCursor = {
  readonly span: number;
  readonly bars: readonly Bar[];
  readonly swings: readonly Swing[];
};

export function createSwingCursor(span = 2): SwingCursor {
  assertSpan(span);
  return { span, bars: [], swings: [] };
}

export function pushSwingBar(cursor: SwingCursor, bar: Bar): void {
  const bars = cursor.bars as Bar[];
  const index = bars.length;
  bars.push(bar);
  const candidate = index - cursor.span;
  if (candidate < cursor.span) return;
  const found: Swing[] = [];
  pushRaw(found, bars, candidate, cursor.span);
  let swings = cursor.swings as Swing[];
  for (const swing of found) swings = absorbSwing(swings, swing);
  (cursor as { swings: readonly Swing[] }).swings = swings;
}

function assertSpan(span: number): void {
  if (!Number.isInteger(span) || span < 1) {
    throw new TypeError("findSwings: span must be an integer >= 1");
  }
}

function pushRaw(found: Swing[], bars: readonly Bar[], index: number, span: number): void {
  const bar = bars[index];
  if (!bar) return;
  if (isSwingHigh(bars, index, span)) {
    found.push({ kind: "high", index, price: bar.high });
  }
  if (isSwingLow(bars, index, span)) {
    found.push({ kind: "low", index, price: bar.low });
  }
}

function absorbSwing(swings: readonly Swing[], swing: Swing): Swing[] {
  const prev = swings[swings.length - 1];
  if (prev && prev.kind === swing.kind) {
    if (!isMoreExtreme(swing, prev)) return swings;
    const next = swings.slice(0, -1);
    next.push(swing);
    return next;
  }
  return [...swings, swing];
}

function isSwingHigh(bars: readonly Bar[], index: number, span: number): boolean {
  const high = bars[index]!.high;
  for (let j = index - span; j < index; j++) {
    if (high <= bars[j]!.high) return false;
  }
  for (let j = index + 1; j <= index + span; j++) {
    if (high < bars[j]!.high) return false;
  }
  return true;
}

function isSwingLow(bars: readonly Bar[], index: number, span: number): boolean {
  const low = bars[index]!.low;
  for (let j = index - span; j < index; j++) {
    if (low >= bars[j]!.low) return false;
  }
  for (let j = index + 1; j <= index + span; j++) {
    if (low > bars[j]!.low) return false;
  }
  return true;
}

function collapseAdjacent(swings: readonly Swing[]): Swing[] {
  const sorted = [...swings].sort(
    (a, b) => a.index - b.index || kindOrder(a.kind) - kindOrder(b.kind),
  );
  const out: Swing[] = [];
  for (const swing of sorted) {
    const prev = out[out.length - 1];
    if (prev && prev.kind === swing.kind) {
      if (isMoreExtreme(swing, prev)) out[out.length - 1] = swing;
      continue;
    }
    out.push(swing);
  }
  return out;
}

function kindOrder(kind: SwingKind): number {
  return kind === "high" ? 0 : 1;
}

function isMoreExtreme(swing: Swing, prev: Swing): boolean {
  return swing.kind === "high" ? swing.price > prev.price : swing.price < prev.price;
}
