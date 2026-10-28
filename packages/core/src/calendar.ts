const DAY_MS = 86_400_000;

// Calendar helpers for the date pickers (the backfill range of a trip). Dates are plain
// year/month/day in the user's local calendar; an offset in minutes east of UTC turns them into
// instants. Pure, so the month grid is tested without a screen.

export type CalendarDay = {
  year: number;
  /** 1 to 12. */
  month: number;
  day: number;
  /** False for the days of the neighbouring months that fill the first and last week. */
  inMonth: boolean;
};

/**
 * The weeks of a month, each with seven days, starting on `weekStart` (0 = Sunday, 1 = Monday).
 * The first and last week are filled with days of the neighbouring months.
 */
export function monthGrid(year: number, month: number, weekStart: 0 | 1 = 0): CalendarDay[][] {
  const first = new Date(Date.UTC(year, month - 1, 1));
  const lead = (first.getUTCDay() - weekStart + 7) % 7;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const weeks = Math.ceil((lead + daysInMonth) / 7);
  const start = Date.UTC(year, month - 1, 1 - lead);
  return Array.from({ length: weeks }, (_, w) =>
    Array.from({ length: 7 }, (_, d) => {
      const date = new Date(start + (w * 7 + d) * DAY_MS);
      return {
        year: date.getUTCFullYear(),
        month: date.getUTCMonth() + 1,
        day: date.getUTCDate(),
        inMonth: date.getUTCMonth() + 1 === month && date.getUTCFullYear() === year,
      };
    }),
  );
}

/** The instant a local calendar day begins (00:00 at `offsetMin`). */
export function localDayStartMs(
  date: { year: number; month: number; day: number },
  offsetMin: number,
): number {
  return Date.UTC(date.year, date.month - 1, date.day) - offsetMin * 60_000;
}

/** The instant a local calendar day ends: the last millisecond before the next day. */
export function localDayEndMs(
  date: { year: number; month: number; day: number },
  offsetMin: number,
): number {
  return localDayStartMs(date, offsetMin) + DAY_MS - 1;
}

/** The local calendar date of an instant. */
export function localDateParts(
  ms: number,
  offsetMin: number,
): { year: number; month: number; day: number } {
  const d = new Date(ms + offsetMin * 60_000);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

/** Month before or after, `delta` months away, as year and month. */
export function shiftMonth(
  year: number,
  month: number,
  delta: number,
): { year: number; month: number } {
  const index = year * 12 + (month - 1) + delta;
  return { year: Math.floor(index / 12), month: (((index % 12) + 12) % 12) + 1 };
}
