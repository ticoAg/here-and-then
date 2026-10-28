import { describe, expect, it } from 'vitest';
import {
  buildTripRoute,
  haversineMeters,
  pathLengthM,
  projectToBox,
  simplify,
  type RouteEvent,
  type RouteTrackSample,
} from '../src';

const H = 3_600_000;
const START = Date.UTC(2026, 9, 26, 0, 0, 0); // midnight UTC; the tests use offset 0
const opts = { deviceOffsetMinAt: () => 0 };

const ev = (orderIndex: number, day: number, lat: number | null, lng = 120): RouteEvent => ({
  orderIndex,
  day,
  center: lat === null ? null : { lat, lng },
});
const fix = (
  hours: number,
  lat: number,
  lng = 120,
  accuracyM: number | null = 5,
): RouteTrackSample => ({
  t: START + hours * H,
  lat,
  lng,
  accuracyM,
});

describe('buildTripRoute', () => {
  it('connects event centers per day, joining each day to the previous day', () => {
    const route = buildTripRoute({
      tripStartMs: START,
      events: [ev(0, 1, 30), ev(1, 1, 30.1), ev(2, 2, 30.2), ev(3, 2, 30.3)],
      track: [],
      options: opts,
    });
    expect(route.segments.map((s) => [s.day, s.source, s.points.length])).toEqual([
      [1, 'events', 2],
      [2, 'events', 3], // starts at the last event of day 1
    ]);
    expect(route.segments[1]!.points[0]).toEqual({ lat: 30.1, lng: 120 });
    expect(route.distanceM).toBeCloseTo(
      haversineMeters({ lat: 30, lng: 120 }, { lat: 30.3, lng: 120 }),
      0,
    );
  });

  it('skips events without a position and days with a single point', () => {
    const route = buildTripRoute({
      tripStartMs: START,
      events: [ev(0, 1, 30), ev(1, 1, null)],
      track: [],
      options: opts,
    });
    expect(route.segments).toEqual([]);
    expect(route.distanceM).toBe(0);
  });

  it('prefers the recorded track on days that have one', () => {
    const route = buildTripRoute({
      tripStartMs: START,
      events: [ev(0, 1, 30), ev(1, 1, 30.1), ev(2, 2, 30.2)],
      track: [fix(1, 30), fix(1.1, 30.05), fix(1.2, 30.1)],
      options: opts,
    });
    expect(route.segments.map((s) => [s.day, s.source])).toEqual([
      [1, 'track'],
      [2, 'events'],
    ]);
    // Day 2 starts where the track of day 1 ended.
    expect(route.segments[1]!.points[0]).toEqual({ lat: 30.1, lng: 120 });
  });

  it('drops inaccurate fixes and fixes that barely moved', () => {
    const route = buildTripRoute({
      tripStartMs: START,
      events: [],
      track: [
        fix(1, 30),
        fix(1.1, 30.0000001), // standing still
        fix(1.2, 31, 120, 500), // too inaccurate
        fix(1.2, 30.01),
        fix(1.25, 30.02),
      ],
      options: { ...opts, simplifyToleranceM: 0 },
    });
    expect(route.segments[0]!.points).toHaveLength(3);
    expect(route.distanceM).toBeCloseTo(
      haversineMeters({ lat: 30, lng: 120 }, { lat: 30.02, lng: 120 }),
      0,
    );
  });

  it('cuts the line where the recording has a long gap', () => {
    const route = buildTripRoute({
      tripStartMs: START,
      events: [],
      track: [fix(1, 30), fix(1.1, 30.01), fix(5, 31), fix(5.1, 31.01)],
      options: { ...opts, simplifyToleranceM: 0 },
    });
    expect(route.segments.map((s) => s.points.length)).toEqual([2, 2]);
    expect(route.distanceM).toBeCloseTo(
      haversineMeters({ lat: 30, lng: 120 }, { lat: 30.01, lng: 120 }) +
        haversineMeters({ lat: 31, lng: 120 }, { lat: 31.01, lng: 120 }),
      0,
    );
  });

  it('sorts fixes by time and caps the drawn points per day', () => {
    const track: RouteTrackSample[] = [];
    for (let i = 0; i < 100; i++) track.push(fix(i / 10, 30 + i * 0.001, 120 + (i % 2) * 0.01));
    track.reverse();
    const route = buildTripRoute({
      tripStartMs: START,
      events: [],
      track,
      options: { ...opts, simplifyToleranceM: 0, maxPointsPerDay: 20 },
    });
    const points = route.segments[0]!.points;
    expect(points).toHaveLength(20);
    expect(points[0]!.lat).toBeCloseTo(30);
    expect(points[19]!.lat).toBeCloseTo(30.099);
  });
});

describe('simplify', () => {
  it('removes points on a straight line and keeps corners', () => {
    const line = [0, 1, 2, 3, 4].map((i) => ({ lat: 30 + i * 0.001, lng: 120 }));
    expect(simplify(line, 5)).toEqual([line[0], line[4]]);
    const bent = [...line, { lat: 30.004, lng: 120.01 }];
    expect(simplify(bent, 5)).toEqual([line[0], line[4], bent[5]]);
  });

  it('copes with a closed loop (identical ends)', () => {
    const loop = [
      { lat: 30, lng: 120 },
      { lat: 30.01, lng: 120 },
      { lat: 30, lng: 120 },
    ];
    expect(simplify(loop, 5)).toHaveLength(3);
  });
});

describe('pathLengthM', () => {
  it('is zero for fewer than two points', () => {
    expect(pathLengthM([])).toBe(0);
    expect(pathLengthM([{ lat: 1, lng: 2 }])).toBe(0);
  });
});

describe('projectToBox', () => {
  it('keeps the aspect ratio and the box padding', () => {
    const pts = projectToBox(
      [
        { lat: 0, lng: 0 },
        { lat: 0, lng: 2 },
        { lat: 1, lng: 1 },
      ],
      { width: 300, height: 100, padding: 10 },
    );
    expect(pts[0]!.y).toBeCloseTo(90, 5); // south at the bottom
    expect(pts[2]!.y).toBeCloseTo(10, 5); // north at the top
    expect(pts[0]!.x).toBeCloseTo(10 + (280 - 160) / 2, 1); // 2:1 content centred in 280 wide
    expect(pts[1]!.x - pts[0]!.x).toBeCloseTo(160, 1);
  });

  it('puts a single point in the middle', () => {
    const [p] = projectToBox([{ lat: 5, lng: 5 }], { width: 100, height: 60, padding: 10 });
    expect(p).toEqual({ x: 50, y: 30 });
  });
});
