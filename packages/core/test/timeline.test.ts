import { describe, expect, it } from 'vitest';
import {
  formatUtcOffset,
  groupByMonth,
  groupTimeline,
  localDateOf,
  summarizePlace,
  UNKNOWN_TIME_KEY,
  type TimelinePhoto,
} from '../src';

const H = 3_600_000;
// A device in UTC+08:00, whatever the machine running the tests uses.
const device = { deviceOffsetMinAt: () => 480 };

let n = 0;
function photo(over: Partial<TimelinePhoto> = {}): TimelinePhoto {
  n += 1;
  return {
    id: `p${String(n).padStart(3, '0')}`,
    takenAt: Date.UTC(2026, 9, 3, 4, 0, 0),
    takenOffsetMin: 480,
    lat: 30.2,
    lng: 120.1,
    headingDeg: null,
    placeName: null,
    ...over,
  };
}

describe('localDateOf', () => {
  it('uses the photo offset, not the device offset', () => {
    // 2026-10-03 23:30 UTC is already Oct 4 at UTC+09:00 and still Oct 3 at UTC-05:00.
    const takenAt = Date.UTC(2026, 9, 3, 23, 30);
    expect(localDateOf({ takenAt, takenOffsetMin: 540 }, device)).toMatchObject({
      month: 10,
      day: 4,
      weekday: 0,
      offsetMin: 540,
      offsetAssumed: false,
    });
    expect(localDateOf({ takenAt, takenOffsetMin: -300 }, device)).toMatchObject({ day: 3 });
  });

  it('falls back to the device offset and says so', () => {
    const takenAt = Date.UTC(2026, 9, 3, 20, 0); // 04:00 on Oct 4 at UTC+08:00
    expect(localDateOf({ takenAt, takenOffsetMin: null }, device)).toMatchObject({
      day: 4,
      offsetMin: 480,
      offsetAssumed: true,
    });
  });

  it('has no date without a capture time', () => {
    expect(localDateOf({ takenAt: null, takenOffsetMin: 0 })).toBeNull();
  });

  it('handles year boundaries and negative epochs', () => {
    expect(
      localDateOf({ takenAt: Date.UTC(2025, 11, 31, 20), takenOffsetMin: 480 }, device),
    ).toMatchObject({ year: 2026, month: 1, day: 1 });
    expect(localDateOf({ takenAt: -H, takenOffsetMin: 0 }, device)).toMatchObject({
      year: 1969,
      month: 12,
      day: 31,
    });
  });
});

describe('formatUtcOffset', () => {
  it('formats whole and half hours', () => {
    expect(formatUtcOffset(540)).toBe('UTC+09:00');
    expect(formatUtcOffset(-210)).toBe('UTC-03:30');
    expect(formatUtcOffset(0)).toBe('UTC+00:00');
    expect(formatUtcOffset(345)).toBe('UTC+05:45');
  });
});

describe('summarizePlace', () => {
  it('prefers the most common place name, first seen on ties', () => {
    expect(
      summarizePlace([
        photo({ placeName: 'A' }),
        photo({ placeName: ' B ' }),
        photo({ placeName: 'B' }),
        photo({ placeName: 'A' }),
        photo({ placeName: '  ' }),
      ]),
    ).toEqual({ kind: 'name', name: 'A' });
    expect(summarizePlace([photo({ placeName: 'X' }), photo({ placeName: 'Y' })])).toEqual({
      kind: 'name',
      name: 'X',
    });
  });

  it('summarizes positions in 0.1 degree cells when there are no names', () => {
    const place = summarizePlace([
      photo({ lat: 35.0, lng: 139.0 }),
      photo({ lat: 30.21, lng: 120.12 }),
      photo({ lat: 30.19, lng: 120.08 }),
      photo({ lat: null, lng: null }),
    ]);
    expect(place).toEqual({ kind: 'coords', lat: 30.2, lng: 120.1 });
  });

  it('is none without names or positions', () => {
    expect(summarizePlace([photo({ lat: null, lng: null })])).toEqual({ kind: 'none' });
    expect(summarizePlace([])).toEqual({ kind: 'none' });
  });
});

describe('groupTimeline', () => {
  it('groups by local day, newest first, photos newest first', () => {
    const a = photo({ takenAt: Date.UTC(2026, 9, 3, 2) });
    const b = photo({ takenAt: Date.UTC(2026, 9, 3, 6) });
    const c = photo({ takenAt: Date.UTC(2026, 8, 21, 6) });
    const groups = groupTimeline([c, a, b], device);
    expect(groups.map((g) => g.key)).toEqual(['2026-10-03', '2026-09-21']);
    expect(groups[0]!.photos.map((p) => p.id)).toEqual([b.id, a.id]);
    expect(groups[0]!.monthKey).toBe('2026-10');
    expect(groups[0]!.date).toEqual({ year: 2026, month: 10, day: 3, weekday: 6 });
  });

  it('puts photos without a time in a final group', () => {
    const dated = photo();
    const none1 = photo({ takenAt: null, takenOffsetMin: null });
    const none2 = photo({ takenAt: null, takenOffsetMin: 60 });
    const groups = groupTimeline([none1, dated, none2], device);
    expect(groups.map((g) => g.key)).toEqual(['2026-10-03', UNKNOWN_TIME_KEY]);
    const last = groups[1]!;
    expect(last.date).toBeNull();
    expect(last.photos).toHaveLength(2);
    expect(last.differsFromDevice).toBe(false);
    expect(last.offsetAssumedCount).toBe(0);
  });

  it('splits a day by the photos own timezone', () => {
    // Same instant, 23:30 UTC: Tokyo is already the next day.
    const takenAt = Date.UTC(2026, 9, 3, 23, 30);
    const tokyo = photo({ takenAt, takenOffsetMin: 540 });
    const lima = photo({ takenAt, takenOffsetMin: -300 });
    const groups = groupTimeline([tokyo, lima], device);
    expect(groups.map((g) => g.key)).toEqual(['2026-10-04', '2026-10-03']);
  });

  it('marks groups taken in another timezone than the device', () => {
    const home = photo({ takenAt: Date.UTC(2026, 9, 3, 4), takenOffsetMin: 480 });
    const away = photo({ takenAt: Date.UTC(2026, 8, 21, 4), takenOffsetMin: 540 });
    const [g1, g2] = groupTimeline([home, away], device);
    expect(g1).toMatchObject({ localOffsetMin: 480, differsFromDevice: false });
    expect(g2).toMatchObject({ localOffsetMin: 540, differsFromDevice: true });
  });

  it('compares with the device offset at the time of the photo (DST)', () => {
    const summer = photo({ takenAt: Date.UTC(2026, 6, 1, 12), takenOffsetMin: -240 });
    const winter = photo({ takenAt: Date.UTC(2026, 0, 1, 12), takenOffsetMin: -240 });
    const nyDevice = {
      deviceOffsetMinAt: (ms: number) => (new Date(ms).getUTCMonth() === 6 ? -240 : -300),
    };
    const groups = groupTimeline([summer, winter], nyDevice);
    expect(groups.find((g) => g.key === '2026-07-01')!.differsFromDevice).toBe(false);
    expect(groups.find((g) => g.key === '2026-01-01')!.differsFromDevice).toBe(true);
  });

  it('groups photos without an offset by the device timezone and counts them', () => {
    // 20:00 UTC on Oct 3 is Oct 4 at UTC+08:00.
    const assumed = photo({ takenAt: Date.UTC(2026, 9, 3, 20), takenOffsetMin: null });
    const explicit = photo({ takenAt: Date.UTC(2026, 9, 4, 1), takenOffsetMin: 480 });
    const [g] = groupTimeline([assumed, explicit], device);
    expect(g!.key).toBe('2026-10-04');
    expect(g!.photos).toHaveLength(2);
    expect(g!.offsetAssumedCount).toBe(1);
    expect(g!.localOffsetMin).toBe(480);

    const [only] = groupTimeline([assumed], device);
    expect(only!.localOffsetMin).toBeNull();
    expect(only!.differsFromDevice).toBe(false);
    expect(only!.offsetAssumedCount).toBe(1);
  });

  it('collects the photos without a position, and heading and place facts', () => {
    const withPos = photo({ headingDeg: 90, placeName: 'West Lake' });
    const noPos = photo({ lat: null, lng: null });
    const halfPos = photo({ lat: 30, lng: null });
    const [g] = groupTimeline([withPos, noPos, halfPos], device);
    expect(g!.locatedCount).toBe(1);
    expect(g!.unlocatedIds.sort()).toEqual([noPos.id, halfPos.id].sort());
    expect(g!.headingKnownCount).toBe(1);
    expect(g!.place).toEqual({ kind: 'name', name: 'West Lake' });
  });

  it('keeps extra fields of the input and does not modify the input', () => {
    const input = [{ ...photo(), extra: 1 }];
    const copy = [...input];
    const [g] = groupTimeline(input, device);
    expect(g!.photos[0]!.extra).toBe(1);
    expect(input).toEqual(copy);
  });

  it('returns nothing for no photos', () => {
    expect(groupTimeline([], device)).toEqual([]);
  });
});

describe('groupByMonth', () => {
  it('splits by local month, newest first, unknown time last, keeping photo order', () => {
    const oct1 = photo({ takenAt: Date.UTC(2026, 9, 20) });
    const oct2 = photo({ takenAt: Date.UTC(2026, 9, 2) });
    const sep = photo({ takenAt: Date.UTC(2026, 8, 30, 20), takenOffsetMin: 0 });
    const none = photo({ takenAt: null });
    // Oct 1 at 00:30 in Tokyo is still Sep 30 in UTC: the photo's own offset decides.
    const edge = photo({ takenAt: Date.UTC(2026, 8, 30, 15, 30), takenOffsetMin: 540 });
    const sections = groupByMonth([none, oct1, oct2, sep, edge], device);
    expect(sections.map((s) => s.key)).toEqual(['2026-10', '2026-09', UNKNOWN_TIME_KEY]);
    expect(sections[0]!.photos.map((p) => p.id)).toEqual([oct1.id, oct2.id, edge.id]);
    expect(sections[0]).toMatchObject({ year: 2026, month: 10 });
    expect(sections[2]).toMatchObject({ year: null, month: null });
  });
});
