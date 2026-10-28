import { describe, expect, it } from 'vitest';
import { evaluateCheckIn } from '../src';

const poi = { lat: 29.0, lng: 100.0 };
const northOf = (m: number) => ({ lat: poi.lat + m / 111_195, lng: poi.lng });
const now = 1_760_000_000_000;

const fix = (
  m: number,
  over: Partial<{ timestamp: number; mocked: boolean; accuracyM: number }> = {},
) =>
  ({
    source: 'device',
    ...northOf(m),
    accuracyM: 10,
    timestamp: now - 5_000,
    mocked: false,
    ...over,
  }) as const;
const photo = (m: number, ageMs = 60_000) =>
  ({ source: 'photo', photoId: 'p', ...northOf(m), takenAt: now - ageMs }) as const;

describe('evaluateCheckIn', () => {
  it('reports no position and no POI', () => {
    expect(evaluateCheckIn({ candidates: [], poi, now })).toMatchObject({
      onSite: false,
      chosen: null,
      reason: 'no-position',
    });
    expect(evaluateCheckIn({ candidates: [fix(10)], poi: null, now })).toMatchObject({
      onSite: false,
      distanceM: null,
      reason: 'no-poi',
    });
  });

  it('takes the first candidate that proves presence', () => {
    const r = evaluateCheckIn({ candidates: [fix(40), photo(10)], poi, now });
    expect(r.onSite).toBe(true);
    expect(r.chosen?.source).toBe('device');
  });

  it('falls back to a photo when the device fix is mocked', () => {
    const r = evaluateCheckIn({ candidates: [fix(10, { mocked: true }), photo(30)], poi, now });
    expect(r.onSite).toBe(true);
    expect(r.chosen?.source).toBe('photo');
  });

  it('reports the closest candidate and why it failed when none proves presence', () => {
    const r = evaluateCheckIn({ candidates: [fix(900), photo(300)], poi, now });
    expect(r.onSite).toBe(false);
    expect(r.reason).toBe('too-far');
    expect(r.chosen?.source).toBe('photo');
    expect(r.distanceM).toBeGreaterThan(290);
    expect(r.distanceM).toBeLessThan(310);
  });

  it('refuses an old device fix even when it is at the POI', () => {
    const r = evaluateCheckIn({
      candidates: [fix(5, { timestamp: now - 10 * 60_000 })],
      poi,
      now,
    });
    expect(r).toMatchObject({ onSite: false, reason: 'stale' });
  });
});
