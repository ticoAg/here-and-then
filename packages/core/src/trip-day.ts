import { runtimeOffsetMinAt } from './timeline';

const DAY_MS = 86_400_000;

/**
 * Day of a trip, 1-based, counting local calendar days: the day `startMs` falls on is day 1, and
 * a new day begins at local midnight, not 24 hours after the start. `offsetMin` is the UTC offset
 * in minutes east of UTC used for both instants; default is the device's offset at `atMs`.
 * Times before the start count as day 1.
 */
export function tripDayNumber(
  startMs: number,
  atMs: number,
  offsetMin: number = runtimeOffsetMinAt(atMs),
): number {
  const localDay = (ms: number) => Math.floor((ms + offsetMin * 60_000) / DAY_MS);
  return Math.max(1, localDay(atMs) - localDay(startMs) + 1);
}
