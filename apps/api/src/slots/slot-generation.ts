/** Pure slot-grid helpers shared by generation and unit tests (MZ-029). */

/**
 * Start minutes for consecutive slots that fit fully inside a window.
 * A slot ending exactly at `windowEnd` fits; otherwise the tail is dropped.
 */
export function slotStartsInWindow(
  windowStart: number,
  windowEnd: number,
  duration: number,
): number[] {
  if (duration <= 0 || windowEnd <= windowStart) return [];
  const starts: number[] = [];
  for (let start = windowStart; start + duration <= windowEnd; start += duration) {
    starts.push(start);
  }
  return starts;
}

/** Half-open overlap test: back-to-back intervals are not a conflict. */
export function intervalsOverlap(
  start: number,
  end: number,
  busyStart: number,
  busyEnd: number,
): boolean {
  return busyStart < end && start < busyEnd;
}

/**
 * Booking conflict test with owner buffers. Buffers expand an existing
 * confirmed booking outward, so a new meeting must leave the requested
 * clearance on both sides.
 */
export function bufferedIntervalsOverlap(
  start: number,
  end: number,
  busyStart: number,
  busyEnd: number,
  bufferBeforeMinutes: number,
  bufferAfterMinutes: number,
): boolean {
  const before = Math.max(0, bufferBeforeMinutes) * 60_000;
  const after = Math.max(0, bufferAfterMinutes) * 60_000;
  return intervalsOverlap(start, end, busyStart - before, busyEnd + after);
}
