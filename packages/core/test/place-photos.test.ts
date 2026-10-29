import { describe, expect, it } from 'vitest';
import {
  isOnSitePhoto,
  isPositionCorrected,
  matchesPlaceFilter,
  ON_SITE_RADIUS_M,
  placeHeadings,
  type FilterablePhoto,
  type OnSiteCandidate,
} from '../src';

const POI = { lat: 30.2468, lng: 120.1506 }; // Hangzhou, Broken Bridge
/** A point `m` meters east of the POI. */
const east = (m: number) => ({
  lat: POI.lat,
  lng: POI.lng + m / (111_320 * Math.cos((POI.lat * Math.PI) / 180)),
});

const photo = (patch: Partial<OnSiteCandidate> = {}): OnSiteCandidate => ({
  ...east(40),
  approx: false,
  positionCorrected: false,
  takenAt: 1_760_000_000_000,
  ...patch,
});

describe('isOnSitePhoto', () => {
  it('accepts an exact, original-GPS photo with a time near the POI', () => {
    expect(isOnSitePhoto(photo(), POI)).toBe(true);
  });

  it('uses the named radius, inclusive', () => {
    expect(ON_SITE_RADIUS_M).toBe(150);
    expect(isOnSitePhoto(photo(east(149)), POI)).toBe(true);
    expect(isOnSitePhoto(photo(east(151)), POI)).toBe(false);
  });

  it('never accepts approximate locations, corrected positions, or photos without a time', () => {
    expect(isOnSitePhoto(photo({ approx: true }), POI)).toBe(false);
    expect(isOnSitePhoto(photo({ positionCorrected: true }), POI)).toBe(false);
    expect(isOnSitePhoto(photo({ takenAt: null }), POI)).toBe(false);
    expect(isOnSitePhoto(photo({ lat: null, lng: null }), POI)).toBe(false);
  });
});

describe('isPositionCorrected', () => {
  it('needs both coordinates, like the public rules', () => {
    expect(isPositionCorrected({ correctedLat: 1, correctedLng: 2 })).toBe(true);
    expect(isPositionCorrected({ correctedLat: 1, correctedLng: null })).toBe(false);
    expect(isPositionCorrected({ correctedLat: null, correctedLng: null })).toBe(false);
  });
});

describe('matchesPlaceFilter', () => {
  const now = Date.parse('2026-10-29T08:00:00Z');
  const day = 86_400_000;
  const shot = (patch: Partial<FilterablePhoto> = {}): FilterablePhoto => ({
    ...POI,
    takenAt: now - 5 * day,
    takenOffsetMin: 480,
    takenDate: null,
    ...patch,
  });
  const f = (
    range: 'recent30d' | 'season' | 'all',
    slot: 'dawn' | 'day' | 'sunset' | 'night' | null = null,
  ) => ({ range, slot });

  it('passes everything with all and no slot, including photos without a time', () => {
    expect(matchesPlaceFilter(shot(), POI, f('all'), now)).toBe(true);
    expect(matchesPlaceFilter(shot({ takenAt: null }), POI, f('all'), now)).toBe(true);
    expect(matchesPlaceFilter(shot({ takenAt: null }), POI, f('recent30d'), now)).toBe(false);
    expect(matchesPlaceFilter(shot({ takenAt: null }), POI, f('all', 'day'), now)).toBe(false);
  });

  it('keeps the last 30 days', () => {
    expect(matchesPlaceFilter(shot({ takenAt: now - 29 * day }), POI, f('recent30d'), now)).toBe(
      true,
    );
    expect(matchesPlaceFilter(shot({ takenAt: now - 31 * day }), POI, f('recent30d'), now)).toBe(
      false,
    );
    expect(matchesPlaceFilter(shot({ takenAt: now + day }), POI, f('recent30d'), now)).toBe(false);
  });

  it('keeps the same season of any year, by the place hemisphere', () => {
    // Now is October: autumn in Hangzhou.
    const lastYear = Date.parse('2025-11-02T04:00:00Z');
    const spring = Date.parse('2026-04-02T04:00:00Z');
    expect(matchesPlaceFilter(shot({ takenAt: lastYear }), POI, f('season'), now)).toBe(true);
    expect(matchesPlaceFilter(shot({ takenAt: spring }), POI, f('season'), now)).toBe(false);
    // The same two instants swap in Sydney (now = southern spring, April = autumn).
    const sydney = { lat: -33.87, lng: 151.2 };
    expect(
      matchesPlaceFilter(shot({ ...sydney, takenAt: lastYear }), sydney, f('season'), now),
    ).toBe(true);
    expect(matchesPlaceFilter(shot({ ...sydney, takenAt: spring }), sydney, f('season'), now)).toBe(
      false,
    );
  });

  it('filters by the sun, and only for photos whose owner published the time to the minute', () => {
    const noon = Date.parse('2026-10-20T04:00:00Z'); // 12:00 in Hangzhou
    expect(matchesPlaceFilter(shot({ takenAt: noon }), POI, f('all', 'day'), now)).toBe(true);
    expect(matchesPlaceFilter(shot({ takenAt: noon }), POI, f('all', 'night'), now)).toBe(false);
    const dateOnly = shot({ takenAt: null, takenOffsetMin: null, takenDate: '2026-10-20' });
    expect(matchesPlaceFilter(dateOnly, POI, f('all', 'day'), now)).toBe(false);
    expect(matchesPlaceFilter(dateOnly, POI, f('all'), now)).toBe(true);
  });

  describe('date precision (the stored minute is never read)', () => {
    // Taken on 2026-10-01 at some hidden minute; the public sees only that day.
    const dateOnly = (takenDate: string, lat = POI.lat) =>
      shot({ lat, takenAt: null, takenOffsetMin: null, takenDate });
    const midnight = (iso: string) => Date.parse(`${iso}T00:00:00Z`);

    it('answers recent30d the same at every minute of a day', () => {
      const photo = dateOnly('2026-10-01');
      // 30 days before 2026-10-31 is 2026-10-01: in all day long, out from the next midnight.
      for (const at of ['00:00:00', '09:13:00', '14:37:12', '23:59:59']) {
        const nowAt = Date.parse(`2026-10-31T${at}Z`);
        expect(matchesPlaceFilter(photo, POI, f('recent30d'), nowAt)).toBe(true);
      }
      expect(matchesPlaceFilter(photo, POI, f('recent30d'), midnight('2026-11-01'))).toBe(false);
      expect(
        matchesPlaceFilter(photo, POI, f('recent30d'), Date.parse('2026-11-01T23:59:00Z')),
      ).toBe(false);
    });

    it('does not show a day that has not started yet', () => {
      const nowAt = Date.parse('2026-10-29T23:00:00Z');
      expect(matchesPlaceFilter(dateOnly('2026-10-29'), POI, f('recent30d'), nowAt)).toBe(true);
      expect(matchesPlaceFilter(dateOnly('2026-10-30'), POI, f('recent30d'), nowAt)).toBe(false);
    });

    it('reads the season from the published day', () => {
      expect(matchesPlaceFilter(dateOnly('2025-11-02'), POI, f('season'), now)).toBe(true);
      expect(matchesPlaceFilter(dateOnly('2026-04-02'), POI, f('season'), now)).toBe(false);
      // The last day of a month is still that month at any hour of "now".
      expect(matchesPlaceFilter(dateOnly('2025-09-30'), POI, f('season'), now)).toBe(true);
      expect(matchesPlaceFilter(dateOnly('2025-08-31'), POI, f('season'), now)).toBe(false);
      // Southern hemisphere: the same days swap (now is spring there, April is autumn).
      const sydney = { lat: -33.87, lng: 151.2 };
      expect(matchesPlaceFilter(dateOnly('2025-11-02', -33.87), sydney, f('season'), now)).toBe(
        true,
      );
      expect(matchesPlaceFilter(dateOnly('2026-04-02', -33.87), sydney, f('season'), now)).toBe(
        false,
      );
    });

    it('passes "all" and fails ranges for a photo without any public time', () => {
      const none = dateOnly('2026-10-20');
      none.takenDate = null;
      expect(matchesPlaceFilter(none, POI, f('all'), now)).toBe(true);
      expect(matchesPlaceFilter(none, POI, f('season'), now)).toBe(false);
    });
  });

  it('combines range and slot', () => {
    const sunset = Date.parse('2026-10-20T09:40:00Z'); // 17:40 in Hangzhou, sunset 17:20
    expect(matchesPlaceFilter(shot({ takenAt: sunset }), POI, f('recent30d', 'sunset'), now)).toBe(
      true,
    );
    expect(matchesPlaceFilter(shot({ takenAt: sunset }), POI, f('recent30d', 'dawn'), now)).toBe(
      false,
    );
  });
});

describe('placeHeadings', () => {
  it('counts the eight sectors and names the busiest', () => {
    const h = placeHeadings([270, 265, 280, 90, null, undefined, NaN]);
    expect(h.buckets).toEqual([0, 0, 1, 0, 0, 0, 3, 0]);
    expect(h.unknown).toBe(3);
    expect(h.known).toBe(4);
    expect(h.dominant).toBe('W');
  });

  it('has no dominant sector without headings, and breaks ties towards north', () => {
    expect(placeHeadings([]).dominant).toBeNull();
    expect(placeHeadings([null]).dominant).toBeNull();
    expect(placeHeadings([180, 0]).dominant).toBe('N');
  });
});
