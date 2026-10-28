import { describe, expect, it } from 'vitest';
import { clusterEvents, haversineMeters, type ClusterInput } from '../src';

const MIN = 60_000;
const T0 = Date.UTC(2026, 0, 1, 12, 0, 0);
const here = { lat: 35.0, lng: 139.0 };

// ~111.2 m per 0.001 degree of latitude.
const north = (meters: number) => ({ lat: here.lat + meters / 111_195, lng: here.lng });
const photo = (
  id: string,
  min: number,
  location: ClusterInput['location'] = here,
): ClusterInput => ({
  id,
  takenAtMs: T0 + min * MIN,
  location,
});

describe('clusterEvents', () => {
  it('returns no events for no photos', () => {
    expect(clusterEvents([])).toEqual([]);
  });

  it('keeps nearby, continuous photos in one event', () => {
    const events = clusterEvents([photo('a', 0), photo('b', 10), photo('c', 20, north(50))]);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ ids: ['a', 'b', 'c'], startMs: T0, endMs: T0 + 20 * MIN });
  });

  it('splits on a time gap greater than 45 minutes but not on exactly 45', () => {
    expect(clusterEvents([photo('a', 0), photo('b', 45)])).toHaveLength(1);
    const split = clusterEvents([photo('a', 0), photo('b', 45.01)]);
    expect(split.map((e) => e.ids)).toEqual([['a'], ['b']]);
  });

  it('splits on a distance greater than 200 m', () => {
    expect(haversineMeters(here, north(150))).toBeLessThan(200);
    expect(clusterEvents([photo('a', 0), photo('b', 5, north(150))])).toHaveLength(1);
    const split = clusterEvents([photo('a', 0), photo('b', 5, north(250))]);
    expect(split.map((e) => e.ids)).toEqual([['a'], ['b']]);
  });

  it('sorts by time regardless of input order', () => {
    const events = clusterEvents([photo('c', 20), photo('a', 0), photo('b', 10)]);
    expect(events[0]?.ids).toEqual(['a', 'b', 'c']);
  });

  it('does not split photos without a location by distance, and ignores them for the centroid', () => {
    const events = clusterEvents([photo('a', 0), photo('x', 5, null), photo('b', 10, north(100))]);
    expect(events).toHaveLength(1);
    expect(events[0]?.centroid?.lat).toBeCloseTo((here.lat + north(100).lat) / 2, 9);
  });

  it('measures distance from the last located photo across unlocated ones', () => {
    const events = clusterEvents([photo('a', 0), photo('x', 5, null), photo('b', 10, north(500))]);
    expect(events.map((e) => e.ids)).toEqual([['a', 'x'], ['b']]);
  });

  it('reports a null centroid when no photo has a location', () => {
    expect(clusterEvents([photo('a', 0, null)])[0]?.centroid).toBeNull();
  });

  it('accepts custom thresholds', () => {
    const items = [photo('a', 0), photo('b', 20)];
    expect(clusterEvents(items, { maxGapMs: 10 * MIN })).toHaveLength(2);
    const far = [photo('a', 0), photo('b', 1, north(500))];
    expect(clusterEvents(far, { maxDistanceM: 1000 })).toHaveLength(1);
  });
});
