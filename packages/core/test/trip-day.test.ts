import { describe, expect, it } from 'vitest';
import { tripDayNumber } from '../src';

const H = 3_600_000;
const UTC8 = 480;

describe('tripDayNumber', () => {
  const start = Date.UTC(2026, 9, 3, 15, 0, 0); // 23:00 on Oct 3 in UTC+08:00

  it('is day 1 on the day the trip starts', () => {
    expect(tripDayNumber(start, start, UTC8)).toBe(1);
    expect(tripDayNumber(start, start + 0.9 * H, UTC8)).toBe(1);
  });

  it('starts the next day at local midnight, not 24 hours later', () => {
    expect(tripDayNumber(start, start + 1 * H, UTC8)).toBe(2);
    expect(tripDayNumber(start, start + 24 * H, UTC8)).toBe(2);
    expect(tripDayNumber(start, start + 25 * H, UTC8)).toBe(3);
  });

  it('depends on the offset', () => {
    // In UTC the same instants are Oct 3 15:00 and Oct 3 16:00: still day 1.
    expect(tripDayNumber(start, start + 1 * H, 0)).toBe(1);
  });

  it('counts times before the start as day 1', () => {
    expect(tripDayNumber(start, start - 5 * 24 * H, UTC8)).toBe(1);
  });
});
