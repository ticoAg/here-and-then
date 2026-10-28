import { describe, expect, it } from 'vitest';
import {
  applyBattery,
  applyPointTimes,
  BENCHMARK_TRIP_PREFIX,
  finishBenchmark,
  isBenchmarkTripId,
  newBenchmarkSession,
  summarizeBenchmark,
} from '../src';

const MIN = 60_000;
const HOUR = 3_600_000;
const t0 = 1_760_000_000_000;

const fresh = (level: number | null = 0.9, charging = false) =>
  newBenchmarkSession({
    tripId: `${BENCHMARK_TRIP_PREFIX}1`,
    startedAt: t0,
    intervalMs: 10_000,
    battery: { level, charging },
  });

describe('benchmark trip ids', () => {
  it('are told apart from real trips', () => {
    expect(isBenchmarkTripId(`${BENCHMARK_TRIP_PREFIX}123`)).toBe(true);
    expect(isBenchmarkTripId('0b2f6c1e-5a5c-4d0e-8d56-3f1c9d3b7a10')).toBe(false);
  });
});

describe('applyPointTimes', () => {
  it('counts points and remembers the first and last time', () => {
    const s = applyPointTimes(fresh(), [t0 + 1000, t0 + 11_000, t0 + 21_000]);
    expect(s.pointCount).toBe(3);
    expect(s.firstPointAt).toBe(t0 + 1000);
    expect(s.lastPointAt).toBe(t0 + 21_000);
    expect(s.maxGapMs).toBe(10_000);
    expect(s.gaps).toEqual([]);
  });

  it('counts a point delivered twice once', () => {
    let s = applyPointTimes(fresh(), [t0 + 1000, t0 + 11_000]);
    s = applyPointTimes(s, [t0 + 1000, t0 + 11_000, t0 + 21_000]);
    expect(s.pointCount).toBe(3);
  });

  it('records gaps of a minute or more, also across batches', () => {
    let s = applyPointTimes(fresh(), [t0 + 1000, t0 + 11_000]);
    s = applyPointTimes(s, [t0 + 11_000 + 20 * MIN, t0 + 11_000 + 20 * MIN + 10_000]);
    expect(s.gaps).toEqual([{ fromT: t0 + 11_000, toT: t0 + 11_000 + 20 * MIN }]);
    expect(s.maxGapMs).toBe(20 * MIN);
  });

  it('handles unsorted times', () => {
    const s = applyPointTimes(fresh(), [t0 + 21_000, t0 + 1000, t0 + 11_000]);
    expect(s.pointCount).toBe(3);
    expect(s.lastPointAt).toBe(t0 + 21_000);
  });

  it('does not change the session it is given', () => {
    const s = fresh();
    applyPointTimes(s, [t0 + 1000]);
    expect(s.pointCount).toBe(0);
  });
});

describe('summarizeBenchmark', () => {
  it('filters gaps by the threshold', () => {
    let s = applyPointTimes(fresh(), [t0 + 1000]);
    s = applyPointTimes(s, [t0 + 1000 + 3 * MIN]);
    s = applyPointTimes(s, [t0 + 1000 + 3 * MIN + 15 * MIN]);
    expect(summarizeBenchmark(s, t0 + HOUR, 2 * MIN).gaps).toHaveLength(2);
    expect(summarizeBenchmark(s, t0 + HOUR, 10 * MIN).gaps).toEqual([
      { fromT: t0 + 1000 + 3 * MIN, toT: t0 + 1000 + 18 * MIN },
    ]);
  });

  it('reports the delay to the first point and the current silence', () => {
    const s = applyPointTimes(fresh(), [t0 + 30_000]);
    const sum = summarizeBenchmark(s, t0 + 10 * MIN, 5 * MIN);
    expect(sum.firstPointDelayMs).toBe(30_000);
    expect(sum.silenceMs).toBe(10 * MIN - 30_000);
    expect(sum.elapsedMs).toBe(10 * MIN);
    expect(summarizeBenchmark(fresh(), t0 + 1000, MIN).firstPointDelayMs).toBeNull();
    expect(summarizeBenchmark(fresh(), t0 + 1000, MIN).silenceMs).toBe(1000);
  });

  it('measures up to the end once finished', () => {
    const s = finishBenchmark(applyPointTimes(fresh(), [t0 + 1000]), t0 + 5 * MIN);
    const sum = summarizeBenchmark(s, t0 + 99 * HOUR, MIN);
    expect(sum.elapsedMs).toBe(5 * MIN);
    expect(sum.silenceMs).toBe(5 * MIN - 1000);
  });

  it('computes the battery drain per hour', () => {
    let s = fresh(0.9);
    s = applyBattery(s, t0 + 8 * HOUR, { level: 0.66, charging: false });
    const sum = summarizeBenchmark(s, t0 + 8 * HOUR, MIN);
    expect(sum.batteryStartPercent).toBe(90);
    expect(sum.batteryLatestPercent).toBe(66);
    expect(sum.drainPercentPerHour).toBeCloseTo(3);
    expect(sum.everCharging).toBe(false);
  });

  it('flags a run during which the phone was charging', () => {
    let s = fresh(0.5);
    s = applyBattery(s, t0 + HOUR, { level: 0.6, charging: true });
    s = applyBattery(s, t0 + 2 * HOUR, { level: 0.55, charging: false });
    expect(summarizeBenchmark(s, t0 + 2 * HOUR, MIN).everCharging).toBe(true);
    expect(summarizeBenchmark(fresh(0.5, true), t0, MIN).everCharging).toBe(true);
  });

  it('has no battery figures when the system gave no level', () => {
    let s = fresh(null);
    s = applyBattery(s, t0 + HOUR, { level: null, charging: false });
    const sum = summarizeBenchmark(s, t0 + HOUR, MIN);
    expect(sum.batteryStartPercent).toBeNull();
    expect(sum.batteryLatestPercent).toBeNull();
    expect(sum.drainPercentPerHour).toBeNull();
  });
});
