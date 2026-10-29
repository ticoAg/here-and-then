import { describe, expect, it } from 'vitest';
import {
  boxContains,
  haversineMeters,
  isInAnyPrivacyZone,
  isInPrivacyZone,
  privacyZoneBox,
} from '../src';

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

describe('privacyZoneBox', () => {
  it('contains every point of the circle', () => {
    for (const zone of [
      { ...home, radiusM: 500 },
      { lat: 64.15, lng: -21.94, radiusM: 5000 },
      { lat: -33.87, lng: 151.21, radiusM: 50 },
      { lat: 0, lng: 0, radiusM: 3000 },
    ]) {
      const box = privacyZoneBox(zone);
      for (let bearing = 0; bearing < 360; bearing += 15) {
        // A point just inside the circle in this direction.
        const d = (zone.radiusM * 0.999) / 6_371_008.8;
        const b = (bearing * Math.PI) / 180;
        const lat1 = (zone.lat * Math.PI) / 180;
        const lat2 = Math.asin(
          Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(b),
        );
        const lng2 =
          (zone.lng * Math.PI) / 180 +
          Math.atan2(
            Math.sin(b) * Math.sin(d) * Math.cos(lat1),
            Math.cos(d) - Math.sin(lat1) * Math.sin(lat2),
          );
        const p = { lat: (lat2 * 180) / Math.PI, lng: (lng2 * 180) / Math.PI };
        expect(isInPrivacyZone(p, zone)).toBe(true);
        expect(boxContains(box, p.lat, p.lng)).toBe(true);
      }
    }
  });

  it('is not much larger than the circle', () => {
    const box = privacyZoneBox({ ...home, radiusM: 500 });
    expect(box.north - box.south).toBeLessThan(0.0105);
    expect(box.east - box.west).toBeLessThan(0.0115);
  });

  it('covers all longitudes near the poles and at the antimeridian', () => {
    expect(privacyZoneBox({ lat: 89.99, lng: 10, radiusM: 500 })).toMatchObject({
      west: -180,
      east: 180,
    });
    expect(privacyZoneBox({ lat: 10, lng: 179.999, radiusM: 500 })).toMatchObject({
      west: -180,
      east: 180,
    });
  });
});
