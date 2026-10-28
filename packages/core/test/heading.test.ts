import { describe, expect, it } from 'vitest';
import {
  headingBucket,
  headingSector,
  headingStats,
  normalizeHeading,
  sectorRange,
} from '../src';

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

describe('headingSector', () => {
  const names = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

  it('maps the compass points to their sectors', () => {
    names.forEach((n, i) => expect(headingSector(i * 45)).toBe(n));
  });

  it('treats 0 and 360 as exactly north', () => {
    expect(headingSector(0)).toBe('N');
    expect(headingSector(360)).toBe('N');
    expect(headingSector(-0)).toBe('N');
  });

  it('normalizes negative and over-full-circle angles', () => {
    expect(headingSector(-90)).toBe('W');
    expect(headingSector(-180)).toBe('S');
    expect(headingSector(-360)).toBe('N');
    expect(headingSector(450)).toBe('E');
    expect(headingSector(720)).toBe('N');
    expect(headingSector(-1e-14)).toBe('N');
    expect(headingSector(1080 + 22.5)).toBe('NE');
  });

  it('gives each boundary to the sector that starts there (lower edge inclusive)', () => {
    // 22.5, 67.5, ..., 337.5: the boundary belongs to the clockwise-next sector, and the
    // value just below it to the previous one. 337.5 starts N, so it is not NW.
    for (let i = 0; i < 8; i++) {
      const boundary = i * 45 + 22.5;
      const next = names[(i + 1) % 8];
      expect(headingSector(boundary)).toBe(next);
      expect(headingSector(boundary - 1e-9)).toBe(names[i]);
      expect(headingSector(boundary + 1e-9)).toBe(next);
      // Same boundary reached through the wrap: one turn more or less.
      expect(headingSector(boundary + 360)).toBe(next);
      expect(headingSector(boundary - 360)).toBe(next);
    }
  });

  it('pins the individual boundaries named in the spec', () => {
    expect(headingSector(22.5)).toBe('NE');
    expect(headingSector(67.5)).toBe('E');
    expect(headingSector(112.5)).toBe('SE');
    expect(headingSector(157.5)).toBe('S');
    expect(headingSector(202.5)).toBe('SW');
    expect(headingSector(247.5)).toBe('W');
    expect(headingSector(292.5)).toBe('NW');
    expect(headingSector(337.5)).toBe('N');
    expect(headingSector(337.4999)).toBe('NW');
    expect(headingSector(22.4999)).toBe('N');
    expect(headingSector(359.9999)).toBe('N');
  });

  it('returns null for an unknown heading, never a sector', () => {
    for (const v of [null, undefined, NaN, Infinity, -Infinity]) {
      expect(headingSector(v)).toBeNull();
    }
  });

  it('agrees with headingBucket for every half degree', () => {
    for (let d = -720; d <= 720; d += 0.5) {
      expect(headingSector(d)).toBe(names[headingBucket(d)]);
    }
  });
});

describe('sectorRange', () => {
  it('is half-open and consistent with headingBucket', () => {
    expect(sectorRange(0)).toEqual({ from: 337.5, to: 22.5 });
    expect(sectorRange(1)).toEqual({ from: 22.5, to: 67.5 });
    expect(sectorRange(7)).toEqual({ from: 292.5, to: 337.5 });
    for (let i = 0; i < 8; i++) {
      const { from, to } = sectorRange(i);
      expect(headingBucket(from)).toBe(i); // from is inclusive
      expect(headingBucket(to)).toBe((i + 1) % 8); // to is exclusive
    }
  });
});
