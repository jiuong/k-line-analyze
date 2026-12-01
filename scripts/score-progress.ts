/**
 * Pure formatting helpers for the score CLI progress lines.
 *
 * Everything here is side-effect free so the counters and ETA can be unit
 * tested without starting a scoring run.
 */

const COUNT_FORMAT = new Intl.NumberFormat("en-US");

/** `0ms`, `850ms`, `12.3s`, `2m 03s`, `1h 02m 03s`. */
export function formatDuration(ms: number): string {
  const safe = Number.isFinite(ms) && ms > 0 ? ms : 0;
  if (safe < 1_000) return `${Math.round(safe)}ms`;
  if (safe < 60_000 && safe / 1_000 < 59.95) {
    return `${(safe / 1_000).toFixed(1)}s`;
  }
  const totalSeconds = Math.round(safe / 1_000);
  const seconds = totalSeconds % 60;
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const hours = Math.floor(totalSeconds / 3_600);
  const pad = (value: number): string => String(value).padStart(2, "0");
  if (hours > 0) return `${hours}h ${pad(minutes)}m ${pad(seconds)}s`;
  return `${minutes}m ${pad(seconds)}s`;
}

/** Thousands separators for bar / row counts. */
export function formatCount(value: number): string {
  return COUNT_FORMAT.format(Math.trunc(Number.isFinite(value) ? value : 0));
}

/** Overall completion, floored so `100%` only appears after the last set. */
export function formatProgressPercent(done: number, total: number): string {
  if (
    !Number.isFinite(done) ||
    !Number.isFinite(total) ||
    total <= 0 ||
    done <= 0
  ) {
    return "0%";
  }
  if (done >= total) return "100%";
  return `${Math.floor((done / total) * 100)}%`;
}

/**
 * Remaining time from the average duration of the finished sets.
 * `null` until at least one set has finished (or when the run is already done).
 */
export function estimateEtaMs(
  elapsedMs: number,
  done: number,
  total: number,
): number | null {
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) return null;
  if (
    !Number.isFinite(done) ||
    !Number.isFinite(total) ||
    done <= 0 ||
    done >= total
  ) {
    return null;
  }
  return (elapsedMs / done) * (total - done);
}

export type ProgressTagInput = {
  caseIndex: number;
  caseCount: number;
  setIndex: number;
  setCount: number;
  runIndex: number;
  runCount: number;
};

export type SetPhaseInput =
  | { phase: "detect" }
  | { phase: "filter" | "settle"; index: number; total: number };

/** `detect`, `filter 12/40`, or `settle 3/18`. */
export function formatSetPhase(progress: SetPhaseInput): string {
  if (progress.phase === "detect") return "detect";
  return `${progress.phase} ${progress.index}/${progress.total}`;
}

/** `set 3/8` for one case, `case 1/2 · set 3/8 · run 3/12` for a batch. */
export function progressTag(input: ProgressTagInput): string {
  const set = `set ${input.setIndex}/${input.setCount}`;
  if (input.caseCount <= 1) return set;
  return `case ${input.caseIndex}/${input.caseCount} · ${set} · run ${input.runIndex}/${input.runCount}`;
}
