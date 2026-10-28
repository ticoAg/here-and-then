import { describe, expect, it } from 'vitest';
import {
  batteryGuideBrand,
  drainPercentPerHour,
  findGaps,
  splitTrackSegments,
  trackLengthM,
} from '../src';

const pt = (t: number, lat = 35, lng = 139) => ({ t, lat, lng });

describe('trackLengthM', () => {
  it('is zero for fewer than two points', () => {
    expect(trackLengthM([])).toBe(0);
    expect(trackLengthM([pt(0)])).toBe(0);
  });

  it('adds up the legs in the given order', () => {
    // 0.001 degrees of latitude is about 111 m.
    const length = trackLengthM([pt(0, 35), pt(1, 35.001), pt(2, 35.002), pt(3, 35.001)]);
    expect(length).toBeGreaterThan(330);
    expect(length).toBeLessThan(335);
  });
});

describe('splitTrackSegments', () => {
  it('keeps a track without gaps as one segment', () => {
    const points = [pt(0), pt(1000), pt(2000)];
    expect(splitTrackSegments(points, 5000)).toEqual([points]);
  });

  it('splits where two points are further apart than the limit', () => {
    const points = [pt(0), pt(1000), pt(100_000), pt(101_000)];
    expect(splitTrackSegments(points, 5000)).toEqual([
      [pt(0), pt(1000)],
      [pt(100_000), pt(101_000)],
    ]);
  });

  it('does not split at exactly the limit', () => {
    expect(splitTrackSegments([pt(0), pt(5000)], 5000)).toHaveLength(1);
  });

  it('returns no segments for no points', () => {
    expect(splitTrackSegments([], 5000)).toEqual([]);
  });
});

describe('findGaps', () => {
  it('reports gaps of at least the minimum', () => {
    expect(findGaps([0, 10, 70, 80, 200], 60)).toEqual([
      { fromT: 10, toT: 70, ms: 60 },
      { fromT: 80, toT: 200, ms: 120 },
    ]);
  });

  it('continues an earlier list through previousT', () => {
    expect(findGaps([100], 50, 10)).toEqual([{ fromT: 10, toT: 100, ms: 90 }]);
    expect(findGaps([100], 50)).toEqual([]);
  });
});

describe('drainPercentPerHour', () => {
  it('is the drop in percentage points per hour', () => {
    expect(drainPercentPerHour(0.9, 0.6, 2 * 3_600_000)).toBeCloseTo(15);
  });

  it('is null without readings or with too short a window', () => {
    expect(drainPercentPerHour(null, 0.5, 3_600_000)).toBeNull();
    expect(drainPercentPerHour(0.5, null, 3_600_000)).toBeNull();
    expect(drainPercentPerHour(0.9, 0.89, 5 * 60_000)).toBeNull();
  });

  it('is negative while charging', () => {
    expect(drainPercentPerHour(0.5, 0.6, 3_600_000)).toBeCloseTo(-10);
  });
});

describe('batteryGuideBrand', () => {
  it('maps manufacturers and sub-brands to a guide', () => {
    expect(batteryGuideBrand('xiaomi')).toBe('xiaomi');
    expect(batteryGuideBrand('redmi')).toBe('xiaomi');
    expect(batteryGuideBrand('poco')).toBe('xiaomi');
    expect(batteryGuideBrand('huawei')).toBe('huawei');
    expect(batteryGuideBrand('honor')).toBe('huawei');
    expect(batteryGuideBrand('oppo')).toBe('oppo');
    expect(batteryGuideBrand('realme')).toBe('oppo');
    expect(batteryGuideBrand('vivo')).toBe('vivo');
    expect(batteryGuideBrand('iqoo')).toBe('vivo');
    expect(batteryGuideBrand('samsung')).toBe('samsung');
    expect(batteryGuideBrand('oneplus')).toBe('oneplus');
  });

  it('ignores case and surrounding spaces', () => {
    expect(batteryGuideBrand(' Xiaomi ')).toBe('xiaomi');
  });

  it('falls back to the generic guide', () => {
    expect(batteryGuideBrand('google')).toBe('generic');
    expect(batteryGuideBrand('')).toBe('generic');
    expect(batteryGuideBrand(null)).toBe('generic');
  });
});
