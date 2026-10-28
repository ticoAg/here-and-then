import { describe, expect, it } from 'vitest';
import { haversineMeters } from '../src';

describe('haversineMeters', () => {
  it('is 0 for identical points', () => {
    expect(haversineMeters({ lat: 35, lng: 139 }, { lat: 35, lng: 139 })).toBe(0);
  });

  it('measures one degree of latitude as about 111.2 km', () => {
    const d = haversineMeters({ lat: 0, lng: 0 }, { lat: 1, lng: 0 });
    expect(d).toBeGreaterThan(111_100);
    expect(d).toBeLessThan(111_300);
  });

  it('matches a known city pair (Tokyo Station to Shinjuku Station, about 6.1 km)', () => {
    const d = haversineMeters(
      { lat: 35.681236, lng: 139.767125 },
      { lat: 35.690921, lng: 139.700258 },
    );
    expect(d).toBeGreaterThan(6_000);
    expect(d).toBeLessThan(6_300);
  });

  it('crosses the antimeridian the short way', () => {
    const d = haversineMeters({ lat: 0, lng: 179.5 }, { lat: 0, lng: -179.5 });
    expect(d).toBeGreaterThan(111_000);
    expect(d).toBeLessThan(111_400);
  });

  it('handles antipodal points without NaN', () => {
    const d = haversineMeters({ lat: 0, lng: 0 }, { lat: 0, lng: 180 });
    expect(d).toBeCloseTo(Math.PI * 6_371_008.8, 0);
  });
});
