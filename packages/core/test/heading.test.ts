import { describe, expect, it } from 'vitest';
import { headingBucket, headingStats, normalizeHeading } from '../src';

describe('normalizeHeading', () => {
  it('wraps into [0, 360)', () => {
    expect(normalizeHeading(360)).toBe(0);
    expect(normalizeHeading(720)).toBe(0);
    expect(normalizeHeading(-90)).toBe(270);
    expect(normalizeHeading(-0.5)).toBe(359.5);
  });
});

describe('headingBucket', () => {
  it('puts north on both sides of the 0/360 wrap into bucket 0', () => {
    for (const deg of [0, 360, 359.99, 337.5, 22.49, -22.5 + 0.01]) {
      expect(headingBucket(deg)).toBe(0);
    }
  });

  it('uses inclusive lower edges at bucket boundaries', () => {
    expect(headingBucket(337.49)).toBe(7);
    expect(headingBucket(337.5)).toBe(0);
    expect(headingBucket(22.5)).toBe(1);
    expect(headingBucket(67.49)).toBe(1);
    expect(headingBucket(67.5)).toBe(2);
    expect(headingBucket(180)).toBe(4);
    expect(headingBucket(270)).toBe(6);
  });
});

describe('headingStats', () => {
  it('counts unknown headings separately and never in a bucket', () => {
    const stats = headingStats([0, 359, 90, null, undefined, NaN, Infinity, 180]);
    expect(stats.buckets).toEqual([2, 0, 1, 0, 1, 0, 0, 0]);
    expect(stats.unknown).toBe(4);
  });

  it('returns eight zero buckets for empty input', () => {
    expect(headingStats([])).toEqual({ buckets: [0, 0, 0, 0, 0, 0, 0, 0], unknown: 0 });
  });
});
