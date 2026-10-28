import { describe, expect, it } from 'vitest';
import { localDateParts, localDayEndMs, localDayStartMs, monthGrid, shiftMonth } from '../src';

describe('monthGrid', () => {
  it('fills whole weeks starting on Sunday', () => {
    // October 2026 starts on a Thursday and has 31 days: 5 weeks.
    const grid = monthGrid(2026, 10);
    expect(grid).toHaveLength(5);
    expect(grid.every((w) => w.length === 7)).toBe(true);
    expect(grid[0]![0]).toEqual({ year: 2026, month: 9, day: 27, inMonth: false });
    expect(grid[0]![4]).toEqual({ year: 2026, month: 10, day: 1, inMonth: true });
    expect(grid[4]![6]).toEqual({ year: 2026, month: 10, day: 31, inMonth: true });
  });

  it('can start on Monday', () => {
    const grid = monthGrid(2026, 10, 1);
    expect(grid[0]![0]).toEqual({ year: 2026, month: 9, day: 28, inMonth: false });
  });

  it('handles a month that fits in four weeks and a year change', () => {
    // February 2026 starts on a Sunday and has 28 days.
    expect(monthGrid(2026, 2)).toHaveLength(4);
    const dec = monthGrid(2026, 12);
    const last = dec[dec.length - 1]!;
    expect(last[last.length - 1]!.inMonth || last[last.length - 1]!.year === 2027).toBe(true);
  });
});

describe('local days', () => {
  const day = { year: 2026, month: 10, day: 26 };
  it('converts a local date to the instants it begins and ends', () => {
    const start = localDayStartMs(day, 480);
    expect(new Date(start).toISOString()).toBe('2026-10-25T16:00:00.000Z');
    expect(localDayEndMs(day, 480) - start).toBe(86_400_000 - 1);
  });

  it('reads the local date of an instant', () => {
    const at = Date.UTC(2026, 9, 25, 17, 0, 0); // 01:00 on the 26th at +08:00
    expect(localDateParts(at, 480)).toEqual(day);
    expect(localDateParts(at, 0)).toEqual({ year: 2026, month: 10, day: 25 });
  });
});

describe('shiftMonth', () => {
  it('moves across years in both directions', () => {
    expect(shiftMonth(2026, 12, 1)).toEqual({ year: 2027, month: 1 });
    expect(shiftMonth(2026, 1, -1)).toEqual({ year: 2025, month: 12 });
    expect(shiftMonth(2026, 5, 0)).toEqual({ year: 2026, month: 5 });
    expect(shiftMonth(2026, 5, -17)).toEqual({ year: 2024, month: 12 });
  });
});
