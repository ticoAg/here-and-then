import { describe, expect, it } from 'vitest';
import {
  compass8,
  formatCoordinates,
  formatLocalDateTime,
  formatUtcOffset,
  isValidLatLng,
  localDayKey,
  localParts,
  sameDayWindow,
  sameDayWithoutLocation,
  suggestLocation,
  type TimedPhoto,
} from '../src';

const H = 3_600_000;
const MIN = 60_000;
/** 2026-10-03 00:00 UTC. */
const D0 = Date.UTC(2026, 9, 3);

const photo = (
  id: string,
  takenAt: number | null,
  loc: [number, number] | null = null,
  offset: number | null = 480,
  placeName: string | null = null,
): TimedPhoto => ({
  id,
  takenAt,
  takenOffsetMin: offset,
  lat: loc?.[0] ?? null,
  lng: loc?.[1] ?? null,
  placeName,
});

describe('local time', () => {
  it('reads the wall clock of the original offset, not of the device', () => {
    // 08:42:18 UTC is 16:42:18 at +08:00.
    const t = Date.UTC(2026, 9, 3, 8, 42, 18);
    expect(formatLocalDateTime(t, 480)).toBe('2026-10-03 16:42:18');
    expect(localParts(t, 480)).toMatchObject({ day: 3, hour: 16, weekday: 6, offsetMin: 480 });
    // The same instant in New York (-04:00) is still the morning of the same day.
    expect(formatLocalDateTime(t, -240)).toBe('2026-10-03 04:42:18');
  });

  it('moves to the next calendar day when the offset crosses midnight', () => {
    const t = Date.UTC(2026, 9, 3, 20, 0, 0);
    expect(localDayKey(t, 480)).toBe('2026-10-04');
    expect(localDayKey(t, 0)).toBe('2026-10-03');
  });

  it('uses the fallback offset only when the photo records none', () => {
    const t = Date.UTC(2026, 9, 3, 20, 0, 0);
    expect(localDayKey(t, null)).toBe('2026-10-03');
    expect(localDayKey(t, null, { fallbackOffsetMin: 540 })).toBe('2026-10-04');
    expect(localDayKey(t, 0, { fallbackOffsetMin: 540 })).toBe('2026-10-03');
  });

  it('formats offsets, including half hours and negatives', () => {
    expect(formatUtcOffset(480)).toBe('UTC+08:00');
    expect(formatUtcOffset(-210)).toBe('UTC-03:30');
    expect(formatUtcOffset(0)).toBe('UTC+00:00');
    expect(formatUtcOffset(345)).toBe('UTC+05:45');
  });
});

describe('compass8', () => {
  it('names the eight points and wraps at north', () => {
    expect(compass8(0)).toBe('N');
    expect(compass8(359)).toBe('N');
    expect(compass8(44)).toBe('NE');
    expect(compass8(252.4)).toBe('W');
    expect(compass8(-90)).toBe('W');
    expect(compass8(337.4)).toBe('NW');
    expect(compass8(337.5)).toBe('N');
  });
});

describe('coordinates', () => {
  it('formats with hemisphere letters', () => {
    expect(formatCoordinates({ lat: 30.25934, lng: 120.15172 })).toBe('30.25934° N, 120.15172° E');
    expect(formatCoordinates({ lat: -33.8688, lng: -70.5 })).toBe('33.86880° S, 70.50000° W');
  });

  it('validates ranges', () => {
    expect(isValidLatLng(90, 180)).toBe(true);
    expect(isValidLatLng(-90, -180)).toBe(true);
    expect(isValidLatLng(90.1, 0)).toBe(false);
    expect(isValidLatLng(0, 180.1)).toBe(false);
    expect(isValidLatLng(NaN, 0)).toBe(false);
    expect(isValidLatLng(0, Infinity)).toBe(false);
  });
});

describe('suggestLocation', () => {
  const target = photo('t', D0 + 4 * H); // 12:00 local at +08:00

  it('picks the located photo closest in time on the same day', () => {
    const s = suggestLocation(target, [
      photo('a', D0 + 2 * H, [31.1, 121.1]),
      photo('b', D0 + 4 * H + 20 * MIN, [31.2, 121.2], 480, '  武康路 '),
      photo('c', D0 + 7 * H, [31.3, 121.3]),
    ]);
    expect(s).toMatchObject({
      fromPhotoId: 'b',
      lat: 31.2,
      lng: 121.2,
      placeName: '武康路',
      gapMs: 20 * MIN,
      fromTakenAt: D0 + 4 * H + 20 * MIN,
      fromTakenOffsetMin: 480,
    });
  });

  it('ignores photos without a position, without a time, and the target itself', () => {
    expect(
      suggestLocation(target, [
        photo('n1', D0 + 4 * H + MIN),
        photo('n2', null, [1, 1]),
        { ...target, lat: 5, lng: 5 },
      ]),
    ).toBeNull();
  });

  it('never crosses a local midnight, even when the other day is closer', () => {
    // 23:50 local on the 3rd; the located photo is 20 minutes later, on the 4th.
    const late = photo('late', D0 + 15 * H + 50 * MIN); // 23:50 at +08:00
    const nextDay = photo('next', D0 + 16 * H + 10 * MIN, [1, 2]); // 00:10 on the 4th
    expect(suggestLocation(late, [nextDay])).toBeNull();
    const sameDay = photo('same', D0 + 2 * H, [3, 4]);
    expect(suggestLocation(late, [nextDay, sameDay])?.fromPhotoId).toBe('same');
  });

  it('respects each photo offset when deciding what the same day is', () => {
    // Same UTC hour, but a photo taken at -08:00 is still on the previous local day.
    const west = photo('w', D0 + 20 * H, [9, 9], -480); // 12:00 on the 3rd, local
    const east = photo('e', D0 + 20 * H + 10 * MIN, null, 480); // 04:10 on the 4th, local
    expect(suggestLocation(east, [west])).toBeNull();
    expect(suggestLocation(photo('e2', D0 + 20 * H, null, -480), [west])?.fromPhotoId).toBe('w');
  });

  it('breaks ties toward the earlier photo, then the smaller id', () => {
    const before = photo('z', D0 + 3 * H, [1, 1]);
    const after = photo('a', D0 + 5 * H, [2, 2]);
    expect(suggestLocation(target, [after, before])?.fromPhotoId).toBe('z');
    const twinB = photo('b', D0 + 5 * H, [3, 3]);
    expect(suggestLocation(target, [twinB, after])?.fromPhotoId).toBe('a');
  });

  it('returns null for a target without a capture time', () => {
    expect(suggestLocation(photo('x', null), [photo('a', D0, [1, 1])])).toBeNull();
  });

  it('works on the fallback offset for photos that record none', () => {
    const t = photo('t', D0 + 20 * H, null, null);
    const other = photo('o', D0 + 21 * H, [1, 1], null);
    expect(suggestLocation(t, [other])?.fromPhotoId).toBe('o');
    // Both are on the 4th at +09:00 and on the 3rd at UTC; either way the same day.
    expect(suggestLocation(t, [other], { fallbackOffsetMin: 540 })?.fromPhotoId).toBe('o');
  });
});

describe('sameDayWithoutLocation', () => {
  const anchor = photo('t', D0 + 4 * H);
  const photos = [
    photo('t', D0 + 4 * H),
    photo('a', D0 + H),
    photo('b', D0 + 10 * H),
    photo('located', D0 + 5 * H, [1, 1]),
    photo('other-day', D0 + 20 * H),
    photo('no-time', null),
  ];

  it('collects same-day photos without a position and leaves the excluded ones out', () => {
    expect(sameDayWithoutLocation(anchor, photos, ['t']).map((p) => p.id)).toEqual(['a', 'b']);
    expect(sameDayWithoutLocation(anchor, photos, new Set(['t', 'a'])).map((p) => p.id)).toEqual([
      'b',
    ]);
  });

  it('is empty when the anchor has no capture time', () => {
    expect(sameDayWithoutLocation({ takenAt: null, takenOffsetMin: null }, photos)).toEqual([]);
  });
});

describe('sameDayWindow', () => {
  it('covers the widest possible gap between two photos of one local day', () => {
    // 00:00 local at +14:00 and 23:59 local at -12:00 of the same calendar day.
    const earliest = Date.UTC(2026, 9, 3) - 14 * H;
    const latest = Date.UTC(2026, 9, 3) + 24 * H - MIN + 12 * H;
    const w = sameDayWindow(earliest);
    expect(latest).toBeLessThanOrEqual(w.to);
    expect(localDayKey(earliest, 840)).toBe(localDayKey(latest, -720));
    expect(sameDayWindow(latest).from).toBeLessThanOrEqual(earliest);
  });
});
