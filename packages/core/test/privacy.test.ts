import { describe, expect, it } from 'vitest';
import { haversineMeters, isInAnyPrivacyZone, isInPrivacyZone } from '../src';

const home = { lat: 34.05, lng: -118.25 };

// A point due north of `home` at an exact distance, found by bisection on the haversine function.
function northOf(meters: number) {
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    if (haversineMeters(home, { lat: home.lat + mid, lng: home.lng }) < meters) lo = mid;
    else hi = mid;
  }
  return { lat: home.lat + hi, lng: home.lng };
}

describe('isInPrivacyZone', () => {
  it('is inside at the center', () => {
    expect(isInPrivacyZone(home, { ...home, radiusM: 100 })).toBe(true);
  });

  it('is inside just within the radius and outside just beyond it', () => {
    const zone = { ...home, radiusM: 500 };
    expect(isInPrivacyZone(northOf(499), zone)).toBe(true);
    expect(isInPrivacyZone(northOf(501), zone)).toBe(false);
  });

  it('counts a point exactly on the radius as inside', () => {
    const p = northOf(500);
    const zone = { ...home, radiusM: haversineMeters(home, p) };
    expect(isInPrivacyZone(p, zone)).toBe(true);
  });
});

describe('isInAnyPrivacyZone', () => {
  it('is false with no zones and true when one zone matches', () => {
    expect(isInAnyPrivacyZone(home, [])).toBe(false);
    const far = { lat: 0, lng: 0, radiusM: 10 };
    expect(isInAnyPrivacyZone(home, [far, { ...home, radiusM: 1 }])).toBe(true);
    expect(isInAnyPrivacyZone(home, [far])).toBe(false);
  });
});
