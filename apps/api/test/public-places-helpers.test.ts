import { haversineMeters, ON_SITE_RADIUS_M } from '@hereandthen/core';
import { describe, expect, it } from 'vitest';

import { tripDayCount } from '../src/public/place-blogs';
import { pickPlaceName } from '../src/public/place-info';
import {
  afterCursor,
  compareOnSite,
  onSiteBox,
  sortKeyOf,
  type OnSitePhoto,
} from '../src/public/place-photos';

const photo = (id: string, sortKey: number): OnSitePhoto => ({
  sortKey,
  filterable: { lat: 0, lng: 0, takenAt: 0, takenOffsetMin: 0, timeIsMinute: false },
  dto: {
    id,
    lat: 0,
    lng: 0,
    approx: false,
    headingDeg: null,
    takenAt: null,
    takenOffsetMin: null,
    takenDate: null,
    photographer: { id: 'u', name: 'U' },
    width: 1,
    height: 1,
  },
});

describe('pickPlaceName', () => {
  const names = { en: 'West Lake', 'zh-Hans': '西湖', ja: '西湖', de: 'Westsee' };
  it('prefers the UI language, then English, then the first tag, then the fallback', () => {
    expect(pickPlaceName(names, 'zh-Hans')).toBe('西湖');
    expect(pickPlaceName({ zh: '西湖', en: 'West Lake' }, 'zh-Hans')).toBe('西湖');
    expect(pickPlaceName({ en: 'West Lake', de: 'Westsee' }, 'ja')).toBe('West Lake');
    expect(pickPlaceName({ fr: 'Lac', de: 'Westsee' }, 'en')).toBe('Westsee');
    expect(pickPlaceName({}, 'en', 'Somewhere')).toBe('Somewhere');
    expect(pickPlaceName(null, 'en')).toBe('');
  });
  it('skips blank names', () => {
    expect(pickPlaceName({ ja: '  ', en: 'West Lake' }, 'ja')).toBe('West Lake');
  });
});

describe('sortKeyOf', () => {
  it('is the local wall-clock time for minute precision and the local midnight for a date', () => {
    const at = Date.UTC(2026, 9, 28, 3, 15);
    expect(sortKeyOf({ takenAt: at, takenOffsetMin: 540, takenDate: '2026-10-28' })).toBe(
      Date.UTC(2026, 9, 28, 12, 15),
    );
    expect(sortKeyOf({ takenAt: null, takenOffsetMin: null, takenDate: '2026-10-28' })).toBe(
      Date.UTC(2026, 9, 28),
    );
    expect(sortKeyOf({ takenAt: null, takenOffsetMin: null, takenDate: null })).toBe(0);
  });
});

describe('paging order', () => {
  const list = [photo('b', 5), photo('a', 5), photo('c', 9), photo('d', 1)].sort(compareOnSite);
  it('is newest first with ties by id', () => {
    expect(list.map((p) => p.dto.id)).toEqual(['c', 'a', 'b', 'd']);
  });
  it('continues strictly after a cursor, ties included', () => {
    const after = (t: number, id: string) => afterCursor(list, { t, id }).map((p) => p.dto.id);
    expect(after(9, 'c')).toEqual(['a', 'b', 'd']);
    expect(after(5, 'a')).toEqual(['b', 'd']);
    expect(after(5, 'b')).toEqual(['d']);
    expect(after(1, 'd')).toEqual([]);
    expect(afterCursor(list, null).map((p) => p.dto.id)).toEqual(['c', 'a', 'b', 'd']);
  });
});

describe('tripDayCount', () => {
  const base = { startAt: null, endAt: null, offsetMin: null, distanceM: null } as const;
  const summary = { ...base, originName: null, destinationName: null };
  it('counts local calendar days when the trip has a time range', () => {
    const start = Date.UTC(2026, 9, 1, 23, 0); // 08:00 on the 2nd in Tokyo
    const end = Date.UTC(2026, 9, 3, 1, 0); // 10:00 on the 3rd
    expect(tripDayCount({ ...summary, startAt: start, endAt: end, offsetMin: 540 }, 1)).toBe(2);
    // The same instants read in UTC span three days.
    expect(tripDayCount({ ...summary, startAt: start, endAt: end, offsetMin: 0 }, 1)).toBe(3);
  });
  it('falls back to the highest stop day, at least one', () => {
    expect(tripDayCount(summary, 4)).toBe(4);
    expect(tripDayCount(summary, 0)).toBe(1);
  });
});

describe('onSiteBox', () => {
  it('holds every point within the on-site radius, also near the poles and the date line', () => {
    for (const place of [
      { lat: 35.6586, lng: 139.7454 },
      { lat: 64.1, lng: -21.9 },
      { lat: -17.7, lng: 179.99 },
      { lat: 0, lng: -180 },
    ]) {
      const box = onSiteBox(place);
      for (const bearing of [0, 45, 90, 135, 180, 225, 270, 315]) {
        const rad = (bearing * Math.PI) / 180;
        const meters = ON_SITE_RADIUS_M;
        const lat = place.lat + (Math.cos(rad) * meters) / 111_195;
        let lng =
          place.lng + (Math.sin(rad) * meters) / (111_195 * Math.cos((place.lat * Math.PI) / 180));
        if (lng > 180) lng -= 360;
        if (lng < -180) lng += 360;
        expect(haversineMeters(place, { lat, lng })).toBeLessThan(ON_SITE_RADIUS_M + 2);
        expect(lat >= box.south && lat <= box.north).toBe(true);
        expect(lng >= box.west && lng <= box.east).toBe(true);
      }
    }
  });
});
