import { describe, expect, it } from 'vitest';
import {
  canCompareSameSpot,
  headingDifferenceDeg,
  isSameSpot,
  privacyZoneBox,
  sameSpotBox,
  SAME_SPOT_HEADING_TOLERANCE_DEG,
  SAME_SPOT_RADIUS_M,
  type SpotPhoto,
} from '../src';

const base: SpotPhoto = { lat: 30.2468, lng: 120.1506, approx: false, headingDeg: 255 };
const metersEast = (m: number) => m / (111_320 * Math.cos((base.lat * Math.PI) / 180));
const other = (patch: Partial<SpotPhoto> = {}, dEastM = 10): SpotPhoto => ({
  ...base,
  lng: base.lng + metersEast(dEastM),
  ...patch,
});

describe('headingDifferenceDeg', () => {
  it('is the smaller angle across north', () => {
    expect(headingDifferenceDeg(350, 10)).toBe(20);
    expect(headingDifferenceDeg(10, 350)).toBe(20);
    expect(headingDifferenceDeg(0, 180)).toBe(180);
    expect(headingDifferenceDeg(-90, 270)).toBe(0);
    expect(headingDifferenceDeg(90, 270)).toBe(180);
  });
});

describe('isSameSpot', () => {
  it('uses the named limits', () => {
    expect(SAME_SPOT_RADIUS_M).toBe(50);
    expect(SAME_SPOT_HEADING_TOLERANCE_DEG).toBe(20);
  });

  it('matches close photos with a similar heading, and is symmetric', () => {
    expect(isSameSpot(base, other({ headingDeg: 270 }))).toBe(true);
    expect(isSameSpot(other({ headingDeg: 270 }), base)).toBe(true);
  });

  it('applies the distance and heading limits', () => {
    expect(isSameSpot(base, other({}, 49))).toBe(true);
    expect(isSameSpot(base, other({}, 52))).toBe(false);
    expect(isSameSpot(base, other({ headingDeg: 275 }))).toBe(true); // 20 exactly
    expect(isSameSpot(base, other({ headingDeg: 276 }))).toBe(false);
    expect(isSameSpot({ ...base, headingDeg: 355 }, other({ headingDeg: 12 }))).toBe(true);
  });

  it('needs exact locations and known headings on both sides', () => {
    expect(isSameSpot(base, other({ approx: true }))).toBe(false);
    expect(isSameSpot({ ...base, approx: true }, other())).toBe(false);
    expect(isSameSpot(base, other({ headingDeg: null }))).toBe(false);
    expect(isSameSpot({ ...base, headingDeg: null }, other())).toBe(false);
    expect(canCompareSameSpot({ ...base, headingDeg: Number.NaN })).toBe(false);
  });
});

describe('sameSpotBox', () => {
  it('contains every match and is null for a photo that cannot be compared', () => {
    const box = sameSpotBox(base);
    expect(box).toEqual(privacyZoneBox({ lat: base.lat, lng: base.lng, radiusM: 50 }));
    const edge = other({}, 50);
    expect(box && edge.lng <= box.east && edge.lng >= box.west).toBe(true);
    expect(sameSpotBox({ ...base, approx: true })).toBeNull();
    expect(sameSpotBox({ ...base, headingDeg: null })).toBeNull();
  });
});
