import { describe, expect, it } from 'vitest';
import { findHome, suggestTrips, type AlbumPhoto } from '../src';

const DAY = 86_400_000;
const D0 = Date.UTC(2026, 6, 1, 4, 0, 0); // 2026-07-01 04:00 UTC = 12:00 at +08:00
const HOME = { lat: 30.27, lng: 120.15 };
const QINGDAO = { lat: 36.07, lng: 120.38 };
const opts = { deviceOffsetMinAt: () => 480 };

let n = 0;
const photo = (
  day: number,
  where: { lat: number; lng: number },
  extra: Partial<AlbumPhoto> = {},
  hourShift = 0,
): AlbumPhoto => ({
  id: `p${++n}`,
  takenAt: D0 + day * DAY + hourShift * 3_600_000,
  takenOffsetMin: 480,
  lat: where.lat + (n % 7) * 0.0005,
  lng: where.lng + (n % 5) * 0.0005,
  ...extra,
});

/** One photo per day at home for `days` days. */
const homeLife = (days: number) => Array.from({ length: days }, (_, d) => photo(d, HOME));
const trip = (from: number, count: number, where = QINGDAO, perDay = 3) =>
  Array.from({ length: count * perDay }, (_, i) =>
    photo(from + Math.floor(i / perDay), where, {}, i % perDay),
  );

describe('findHome', () => {
  it('is the place with photos on the most different days', () => {
    // 30 photos on one trip day do not beat 6 different days at home.
    const photos = [...homeLife(6), ...Array.from({ length: 30 }, () => photo(10, QINGDAO))];
    const home = findHome(photos, opts)!;
    expect(home.lat).toBeCloseTo(HOME.lat, 1);
  });

  it('is null without located photos', () => {
    expect(findHome([{ id: 'x', takenAt: 1, takenOffsetMin: 0, lat: null, lng: null }])).toBeNull();
  });
});

describe('suggestTrips', () => {
  it('suggests a multi-day run away from home', () => {
    const photos = [...homeLife(20), ...trip(21, 3)];
    const found = suggestTrips(photos, opts);
    expect(found).toHaveLength(1);
    const s = found[0]!;
    expect(s.days).toBe(3);
    expect(s.photoCount).toBe(9);
    expect(s.center.lat).toBeCloseTo(QINGDAO.lat, 1);
    expect(s.place.kind).toBe('coords');
    expect(s.samplePhotoIds.length).toBeGreaterThan(0);
    expect(s.key).toMatch(/^2026-07-22@36\.0,120\.3$/);
  });

  it('ignores a single day, too few photos and the trip at home', () => {
    expect(suggestTrips([...homeLife(20), ...trip(21, 1)], opts)).toEqual([]);
    expect(suggestTrips([...homeLife(20), ...trip(21, 2, QINGDAO, 1)], opts)).toEqual([]);
    expect(suggestTrips(homeLife(20), opts)).toEqual([]);
  });

  it('separates two trips by a photo at home and sorts newest first', () => {
    const photos = [...homeLife(30), ...trip(31, 2), photo(34, HOME), ...trip(36, 3)];
    const found = suggestTrips(photos, opts);
    expect(found.map((s) => s.days)).toEqual([3, 2]);
  });

  it('keeps one trip across a short pause and splits at a long one', () => {
    const short = [...homeLife(30), ...trip(31, 1), ...trip(33, 1)];
    expect(suggestTrips(short, opts)).toHaveLength(1);
    const long = [...homeLife(30), ...trip(31, 1), ...trip(38, 1)];
    expect(suggestTrips(long, { ...opts, minDays: 1, minPhotos: 1 })).toHaveLength(2);
  });

  it('keeps the key when photos are added after the end of the run', () => {
    const base = [...homeLife(20), ...trip(21, 3)];
    const a = suggestTrips(base, opts)[0]!;
    const b = suggestTrips([...base, ...trip(24, 1)], opts)[0]!;
    expect(b.key).toBe(a.key);
    expect(b.photoCount).toBeGreaterThan(a.photoCount);
  });

  it('drops runs that overlap an existing trip', () => {
    const photos = [...homeLife(20), ...trip(21, 3)];
    const covered = [{ startMs: D0 + 22 * DAY, endMs: D0 + 23 * DAY }];
    expect(suggestTrips(photos, { ...opts, excludeRanges: covered })).toEqual([]);
    const elsewhere = [{ startMs: D0, endMs: D0 + 5 * DAY }];
    expect(suggestTrips(photos, { ...opts, excludeRanges: elsewhere })).toHaveLength(1);
  });

  it('uses the most common place name of the run', () => {
    const named = trip(21, 3).map((p) => ({ ...p, placeName: '青岛' }));
    const [s] = suggestTrips([...homeLife(20), ...named], opts);
    expect(s!.place).toEqual({ kind: 'name', name: '青岛' });
  });

  it('ignores photos without time or position and accepts a given home', () => {
    const photos: AlbumPhoto[] = [
      ...trip(21, 3),
      { id: 'no-time', takenAt: null, takenOffsetMin: null, lat: 1, lng: 1 },
      { id: 'no-pos', takenAt: D0, takenOffsetMin: null, lat: null, lng: null },
    ];
    expect(suggestTrips(photos, { ...opts, home: HOME })).toHaveLength(1);
    expect(suggestTrips(photos, { ...opts, home: null })).toEqual([]);
  });
});
