import { describe, expect, it } from 'vitest';
import { segmentTripEvents, type EventItem } from '../src';

const MIN = 60_000;
const T0 = Date.UTC(2026, 9, 26, 0, 0, 0); // 2026-10-26 00:00 UTC
const UTC8 = () => 480;

const photo = (id: string, atMin: number, extra: Partial<EventItem> = {}): EventItem => ({
  id,
  kind: 'photo',
  atMs: T0 + atMin * MIN,
  ...extra,
});
const at = (lat: number, lng: number) => ({ location: { lat, lng } });
// 0.001 degrees of latitude is about 111 m.
const lat = (n: number) => 30 + n * 0.001;

const segment = (items: EventItem[], opts = {}) =>
  segmentTripEvents(items, T0, { deviceOffsetMinAt: UTC8, ...opts });

describe('segmentTripEvents', () => {
  it('returns nothing for no records', () => {
    expect(segment([])).toEqual([]);
  });

  it('keeps close records in one event and orders members by time', () => {
    const events = segment([
      photo('b', 10, at(lat(0), 120)),
      photo('a', 0, at(lat(0), 120)),
      photo('c', 20, at(lat(1), 120)),
    ]);
    expect(events).toHaveLength(1);
    expect(events[0]!.items.map((i) => i.id)).toEqual(['a', 'b', 'c']);
    expect(events[0]!.startMs).toBe(T0);
    expect(events[0]!.endMs).toBe(T0 + 20 * MIN);
  });

  it('starts a new event after a pause longer than the gap, inclusive limit', () => {
    const joined = segment([photo('a', 0), photo('b', 45)]);
    expect(joined).toHaveLength(1);
    const split = segment([photo('a', 0), photo('b', 46)]);
    expect(split).toHaveLength(2);
  });

  it('starts a new event when the record is farther than the distance from the centroid', () => {
    const near = segment([photo('a', 0, at(lat(0), 120)), photo('b', 5, at(lat(1.5), 120))]);
    expect(near).toHaveLength(1); // about 167 m
    const far = segment([photo('a', 0, at(lat(0), 120)), photo('b', 5, at(lat(2.5), 120))]);
    expect(far).toHaveLength(2); // about 278 m
  });

  it('measures the distance from the centroid, not from the previous record', () => {
    // A walk in 150 m steps: each step is near the previous record, but it drifts away.
    const walk = [0, 1.35, 2.7, 4.05, 5.4].map((n, i) => photo(`p${i}`, i * 5, at(lat(n), 120)));
    const events = segment(walk);
    expect(events.length).toBeGreaterThan(1);
  });

  it('joins records of the same POI however far apart, and splits different POIs', () => {
    const same = segment([
      photo('a', 0, { ...at(lat(0), 120), poiId: 'park' }),
      photo('b', 10, { ...at(lat(10), 120), poiId: 'park' }),
    ]);
    expect(same).toHaveLength(1);
    expect(same[0]!.poiId).toBe('park');

    const different = segment([
      photo('a', 0, { ...at(lat(0), 120), poiId: 'shop-1' }),
      photo('b', 10, { ...at(lat(0.2), 120), poiId: 'shop-2' }),
    ]);
    expect(different).toHaveLength(2);
  });

  it('lets a record without POI join an event with one when it is near', () => {
    const events = segment([
      photo('a', 0, { ...at(lat(0), 120), poiId: 'temple' }),
      photo('b', 5, at(lat(0.5), 120)),
      photo('c', 10, at(lat(5), 120)),
    ]);
    expect(events.map((e) => e.items.map((i) => i.id))).toEqual([['a', 'b'], ['c']]);
    expect(events[0]!.poiId).toBe('temple');
    expect(events[1]!.poiId).toBeNull();
  });

  it('never splits records without a position by distance', () => {
    const events = segment([
      photo('a', 0, at(lat(0), 120)),
      photo('b', 5),
      photo('c', 10, at(lat(0), 120)),
    ]);
    expect(events).toHaveLength(1);
  });

  it('puts photos and notes together and reports their ids separately', () => {
    const events = segment([
      photo('p1', 0, at(lat(0), 120)),
      { id: 'n1', kind: 'note', atMs: T0 + 5 * MIN, location: { lat: lat(0), lng: 120 } },
    ]);
    expect(events[0]!.photoIds).toEqual(['p1']);
    expect(events[0]!.noteIds).toEqual(['n1']);
  });

  it('computes the centroid of the located records, null without any', () => {
    const [e] = segment([photo('a', 0, at(30, 120)), photo('b', 1, at(30.001, 120.001))]);
    expect(e!.center!.lat).toBeCloseTo(30.0005, 6);
    expect(e!.center!.lng).toBeCloseTo(120.0005, 6);
    expect(segment([photo('a', 0)])[0]!.center).toBeNull();
  });

  it('numbers days by the local calendar day of the trip start', () => {
    // Trip starts 2026-10-26 23:00 local (15:00 UTC); +08:00.
    const start = Date.UTC(2026, 9, 26, 15, 0, 0);
    const mk = (id: string, ms: number): EventItem => ({ id, kind: 'photo', atMs: ms });
    const events = segmentTripEvents(
      [mk('a', start), mk('b', start + 2 * 3_600_000), mk('c', start + 26 * 3_600_000)],
      start,
      { deviceOffsetMinAt: () => 480, maxGapMs: 3_600_000 },
    );
    // a is on day 1; b is 01:00 the next local day = day 2; c is 01:00 two days later = day 3.
    expect(events.map((e) => e.day)).toEqual([1, 2, 3]);
  });

  it('uses the offset recorded on a photo for its day', () => {
    const start = Date.UTC(2026, 9, 26, 12, 0, 0);
    const [e] = segmentTripEvents(
      [{ id: 'a', kind: 'photo', atMs: start + 13 * 3_600_000, offsetMin: 540 }],
      start,
      { deviceOffsetMinAt: () => 0 },
    );
    // 01:00 UTC next day is 10:00 at +09:00 on the next day; the start is 21:00 at +09:00.
    expect(e!.offsetMin).toBe(540);
    expect(e!.day).toBe(2);
  });

  it('honours configured thresholds', () => {
    const items = [photo('a', 0, at(lat(0), 120)), photo('b', 20, at(lat(3), 120))];
    expect(segment(items)).toHaveLength(2); // 333 m
    expect(segment(items, { maxDistanceM: 500 })).toHaveLength(1);
    expect(segment(items, { maxGapMs: 10 * MIN, maxDistanceM: 500 })).toHaveLength(2);
  });

  it('ignores records with a non-finite time', () => {
    expect(segment([{ id: 'x', kind: 'photo', atMs: Number.NaN }])).toEqual([]);
  });
});
