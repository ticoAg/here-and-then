import { describe, expect, it } from 'vitest';
import {
  avatarInitial,
  avatarToneIndex,
  shortPublicDate,
  DEFAULT_SAME_SPOT_FILTER,
  matchesSameSpotFilter,
  publicSeason,
  publicSlot,
  publicTimePrecision,
  RESET_SAME_SPOT_FILTER,
  sameSpotFilterActive,
  sameSpotInfo,
  sameSpotUnavailableReason,
  sameSpotView,
  seasonFilterApplies,
  type PublicPhotoDto,
} from '../src';

const HANGZHOU = { lat: 30.2468, lng: 120.1506 };
const metersEast = (m: number) => m / (111_320 * Math.cos((HANGZHOU.lat * Math.PI) / 180));

function photo(id: string, patch: Partial<PublicPhotoDto> = {}): PublicPhotoDto {
  return {
    id,
    ...HANGZHOU,
    approx: false,
    headingDeg: 252,
    takenAt: null,
    takenOffsetMin: null,
    takenDate: '2026-10-03',
    photographer: { id: 'u1', name: 'Lin' },
    width: 4000,
    height: 3000,
    ...patch,
  };
}

/** 2025-10-04 17:40 in Hangzhou (UTC+8): the sun is a few degrees up in the west. */
const SUNSET = Date.UTC(2025, 9, 4, 9, 40);

describe('publicTimePrecision', () => {
  it('tells the minute, the day and nothing apart', () => {
    expect(
      publicTimePrecision({ takenAt: SUNSET, takenOffsetMin: 480, takenDate: '2025-10-04' }),
    ).toBe('minute');
    expect(
      publicTimePrecision({ takenAt: null, takenOffsetMin: null, takenDate: '2025-10-04' }),
    ).toBe('date');
    expect(publicTimePrecision({ takenAt: null, takenOffsetMin: null, takenDate: null })).toBe(
      'none',
    );
  });
});

describe('publicSeason', () => {
  it('reads the month of the published local day', () => {
    expect(publicSeason(photo('a', { takenDate: '2026-10-03' }))).toBe('autumn');
    expect(publicSeason(photo('a', { takenDate: '2026-12-01' }))).toBe('winter');
    expect(publicSeason(photo('a', { takenDate: '2026-03-31' }))).toBe('spring');
  });

  it('is flipped south of the equator and null without a date', () => {
    expect(publicSeason(photo('a', { lat: -33.9, takenDate: '2026-10-03' }))).toBe('spring');
    expect(publicSeason(photo('a', { takenDate: null }))).toBeNull();
    expect(publicSeason(photo('a', { takenDate: 'garbage' }))).toBeNull();
  });

  it('uses the local month of a minute near midnight', () => {
    // 2026-09-30 23:30 UTC is already 2026-10-01 07:30 in UTC+8.
    const p = photo('a', {
      takenAt: Date.UTC(2026, 8, 30, 23, 30),
      takenOffsetMin: 480,
      takenDate: '2026-10-01',
    });
    expect(publicSeason(p)).toBe('autumn');
  });
});

describe('publicSlot', () => {
  it('needs the published minute (decision 11)', () => {
    expect(publicSlot(photo('a', { takenAt: null }))).toBeNull();
    expect(publicSlot(photo('a', { takenAt: SUNSET, takenOffsetMin: 480 }))).toBe('sunset');
  });
});

describe('sameSpotUnavailableReason', () => {
  it('names what is missing', () => {
    expect(sameSpotUnavailableReason({ approx: false, headingDeg: 10 })).toBeNull();
    expect(sameSpotUnavailableReason({ approx: true, headingDeg: 10 })).toBe('approx');
    expect(sameSpotUnavailableReason({ approx: false, headingDeg: null })).toBe('noHeading');
    expect(sameSpotUnavailableReason({ approx: true, headingDeg: null })).toBe('both');
  });
});

describe('sameSpotInfo', () => {
  const base = photo('base');

  it('is null for photos that are not a same-spot match', () => {
    expect(sameSpotInfo(base, photo('far', { lng: HANGZHOU.lng + metersEast(80) }))).toBeNull();
    expect(sameSpotInfo(base, photo('turned', { headingDeg: 100 }))).toBeNull();
    expect(sameSpotInfo(base, photo('blind', { headingDeg: null }))).toBeNull();
  });

  it('reports distance, heading difference, season and slot', () => {
    const info = sameSpotInfo(
      base,
      photo('m', {
        lng: HANGZHOU.lng + metersEast(12),
        headingDeg: 248,
        takenAt: SUNSET,
        takenOffsetMin: 480,
        takenDate: '2025-10-04',
      }),
    );
    expect(info).toEqual({ distanceM: 12, headingDiffDeg: 4, season: 'autumn', slot: 'sunset' });
  });
});

describe('same-spot filters', () => {
  const base = photo('base', { takenDate: '2026-10-03' });
  const autumnMinute = photo('a', {
    takenAt: SUNSET,
    takenOffsetMin: 480,
    takenDate: '2025-10-04',
  });
  const autumnDay = photo('b', { takenDate: '2024-10-20' });
  const spring = photo('c', { takenDate: '2025-04-12' });
  const undated = photo('d', { takenDate: null });
  const all = [autumnMinute, autumnDay, spring, undated];

  it('opens on the same season with every slot, like the board', () => {
    expect(DEFAULT_SAME_SPOT_FILTER).toEqual({ season: 'same', slot: 'all' });
    expect(sameSpotFilterActive(base, DEFAULT_SAME_SPOT_FILTER)).toBe(true);
    expect(sameSpotFilterActive(base, RESET_SAME_SPOT_FILTER)).toBe(false);
  });

  it('keeps the base photo season, drops other seasons and undated photos', () => {
    const ids = all
      .filter((p) => matchesSameSpotFilter(base, p, DEFAULT_SAME_SPOT_FILTER))
      .map((p) => p.id);
    expect(ids).toEqual(['a', 'b']);
  });

  it('keeps date-only photos out of a slot filter (decision 11) but in 全部时段', () => {
    const sunset = { season: 'all', slot: 'sunset' } as const;
    expect(all.filter((p) => matchesSameSpotFilter(base, p, sunset)).map((p) => p.id)).toEqual([
      'a',
    ]);
    expect(
      all.filter((p) => matchesSameSpotFilter(base, p, RESET_SAME_SPOT_FILTER)).map((p) => p.id),
    ).toEqual(['a', 'b', 'c', 'd']);
  });

  it('does not restrict by season when the base photo has no public date', () => {
    const undatedBase = photo('base', { takenDate: null });
    expect(seasonFilterApplies(undatedBase)).toBe(false);
    expect(sameSpotFilterActive(undatedBase, DEFAULT_SAME_SPOT_FILTER)).toBe(false);
    expect(matchesSameSpotFilter(undatedBase, spring, DEFAULT_SAME_SPOT_FILTER)).toBe(true);
  });
});

describe('sameSpotView', () => {
  const base = photo('base');
  const match = photo('a', { takenDate: '2025-10-04' });
  const winter = photo('b', { takenDate: '2025-01-18' });

  it('is unavailable for a photo that cannot be compared', () => {
    expect(sameSpotView(photo('x', { approx: true }), [match], RESET_SAME_SPOT_FILTER)).toEqual({
      kind: 'unavailable',
    });
    expect(sameSpotView(photo('x', { headingDeg: null }), [], RESET_SAME_SPOT_FILTER)).toEqual({
      kind: 'unavailable',
    });
  });

  it('tells "nobody shot here" from "the filter hides everything"', () => {
    expect(sameSpotView(base, [], DEFAULT_SAME_SPOT_FILTER)).toEqual({ kind: 'none' });
    expect(sameSpotView(base, [winter], DEFAULT_SAME_SPOT_FILTER)).toEqual({ kind: 'filtered' });
    expect(sameSpotView(base, [winter], RESET_SAME_SPOT_FILTER)).toEqual({
      kind: 'results',
      photos: [winter],
    });
  });

  it('keeps the order of the server', () => {
    const view = sameSpotView(base, [match, winter], RESET_SAME_SPOT_FILTER);
    expect(view.kind === 'results' && view.photos.map((p) => p.id)).toEqual(['a', 'b']);
  });
});

describe('small text helpers', () => {
  it('shortens a day of this year only', () => {
    expect(shortPublicDate('2026-10-03', 2026)).toBe('10-03');
    expect(shortPublicDate('2025-10-03', 2026)).toBe('2025-10-03');
    expect(shortPublicDate('soon', 2026)).toBe('soon');
  });

  it('takes the first character of a name for the avatar', () => {
    expect(avatarInitial('林行')).toBe('林');
    expect(avatarInitial('  kite ')).toBe('K');
    expect(avatarInitial('😀 party')).toBe('😀');
    expect(avatarInitial('   ')).toBe('?');
  });

  it('picks the same tone for the same id, inside the range', () => {
    expect(avatarToneIndex('abc', 5)).toBe(avatarToneIndex('abc', 5));
    for (const id of ['a', 'b', 'c', 'user-1', 'user-2']) {
      expect(avatarToneIndex(id, 5)).toBeGreaterThanOrEqual(0);
      expect(avatarToneIndex(id, 5)).toBeLessThan(5);
    }
    expect(avatarToneIndex('x', 0)).toBe(0);
  });
});
