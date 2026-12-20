const HOUR = 3600;
/** Tick time may land a couple of minutes off the hour boundary. */
const SNAP_TOLERANCE = 180;

/** Whole hours the server clock is ahead of UTC. Unaligned deltas stay 0. */
export function serverOffsetSeconds(serverUnix: number, utcUnix: number): number {
  const delta = Math.trunc(serverUnix) - Math.trunc(utcUnix);
  const hours = Math.round(delta / HOUR);
  const snapped = hours * HOUR;
  if (Math.abs(delta - snapped) > SNAP_TOLERANCE) return 0;
  return snapped;
}

/** Subtract the broker lead from a Unix-seconds field. */
export function shiftUnix(value: number, offset: number): number {
  return Math.trunc(value) - Math.trunc(offset);
}
