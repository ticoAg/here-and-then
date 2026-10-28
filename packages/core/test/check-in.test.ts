import { describe, expect, it } from 'vitest';
import {
  decideOnSite,
  ON_SITE_MAX_ACCURACY_M,
  ON_SITE_MAX_DISTANCE_M,
  ON_SITE_MAX_FIX_AGE_MS,
  ON_SITE_MAX_PHOTO_AGE_MS,
} from '../src';

const poi = { lat: 29.0, lng: 100.0 };
/** About `m` meters north of the POI (1 degree of latitude is 111.2 km). */
const northOf = (m: number) => ({ lat: poi.lat + m / 111_195, lng: poi.lng });
const device = (over: Partial<{ accuracyM: number | null; ageMs: number; mocked: boolean }> = {}) =>
  ({ source: 'device', accuracyM: 10, ageMs: 5_000, mocked: false, ...over }) as const;

describe('decideOnSite with a device fix', () => {
  it('marks a fresh, accurate fix near the POI as on site and reports the distance', () => {
    const d = decideOnSite({ position: northOf(35), poi, evidence: device() });
    expect(d.onSite).toBe(true);
    expect(d.reason).toBe('ok');
    expect(d.distanceM).toBeGreaterThan(34);
    expect(d.distanceM).toBeLessThan(36);
  });

  it('accepts exactly the limits and refuses just beyond them', () => {
    expect(
      decideOnSite({
        position: northOf(ON_SITE_MAX_DISTANCE_M - 1),
        poi,
        evidence: device({ ageMs: ON_SITE_MAX_FIX_AGE_MS, accuracyM: ON_SITE_MAX_ACCURACY_M }),
      }).onSite,
    ).toBe(true);
    expect(decideOnSite({ position: northOf(105), poi, evidence: device() })).toMatchObject({
      onSite: false,
      reason: 'too-far',
    });
    expect(
      decideOnSite({
        position: northOf(10),
        poi,
        evidence: device({ ageMs: ON_SITE_MAX_FIX_AGE_MS + 1 }),
      }),
    ).toMatchObject({ onSite: false, reason: 'stale' });
    expect(
      decideOnSite({
        position: northOf(10),
        poi,
        evidence: device({ accuracyM: ON_SITE_MAX_ACCURACY_M + 1 }),
      }),
    ).toMatchObject({ onSite: false, reason: 'inaccurate' });
  });

  it('never marks a mocked fix, however close, and says so before any other reason', () => {
    const d = decideOnSite({
      position: northOf(0),
      poi,
      evidence: device({ mocked: true, ageMs: 10 * 60_000 }),
    });
    expect(d).toMatchObject({ onSite: false, reason: 'mocked' });
  });

  it('accepts a fix without a reported accuracy', () => {
    expect(
      decideOnSite({ position: northOf(20), poi, evidence: device({ accuracyM: null }) }).onSite,
    ).toBe(true);
  });

  it('treats a timestamp in the future as a wrong clock, but tolerates a little skew', () => {
    expect(
      decideOnSite({ position: northOf(5), poi, evidence: device({ ageMs: -30_000 }) }).onSite,
    ).toBe(true);
    expect(
      decideOnSite({ position: northOf(5), poi, evidence: device({ ageMs: -5 * 60_000 }) }),
    ).toMatchObject({ onSite: false, reason: 'stale' });
    expect(
      decideOnSite({ position: northOf(5), poi, evidence: device({ ageMs: Number.NaN }) }),
    ).toMatchObject({ onSite: false, reason: 'stale' });
  });
});

describe('decideOnSite with photo GPS', () => {
  it('accepts a photo taken within the window and ignores accuracy and mock flags', () => {
    expect(
      decideOnSite({
        position: northOf(60),
        poi,
        evidence: { source: 'photo', ageMs: ON_SITE_MAX_PHOTO_AGE_MS },
      }).onSite,
    ).toBe(true);
  });

  it('refuses an older photo and a distant one', () => {
    expect(
      decideOnSite({
        position: northOf(60),
        poi,
        evidence: { source: 'photo', ageMs: ON_SITE_MAX_PHOTO_AGE_MS + 1 },
      }),
    ).toMatchObject({ onSite: false, reason: 'stale' });
    expect(
      decideOnSite({
        position: northOf(500),
        poi,
        evidence: { source: 'photo', ageMs: 60_000 },
      }),
    ).toMatchObject({ onSite: false, reason: 'too-far' });
  });
});
