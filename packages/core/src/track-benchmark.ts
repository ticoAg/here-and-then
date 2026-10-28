import { drainPercentPerHour } from './track';

/**
 * State of one S5 run (docs/tech-stack.md section 9): the app records a route in the foreground
 * service for hours and this keeps the numbers the spike asks for. It is plain data so the screen
 * can store it as JSON and carry on after the app process died and restarted.
 */

/** Trip ids of benchmark runs start with this; real trips never do (they are UUIDs). */
export const BENCHMARK_TRIP_PREFIX = 's5-benchmark-';

export function isBenchmarkTripId(tripId: string): boolean {
  return tripId.startsWith(BENCHMARK_TRIP_PREFIX);
}

export type BatterySample = {
  /** UTC milliseconds of the reading. */
  at: number;
  /** 0 to 1. */
  level: number;
  charging: boolean;
};

export type BenchmarkGap = { fromT: number; toT: number };

export type BenchmarkSession = {
  tripId: string;
  startedAt: number;
  /** Null while running. */
  endedAt: number | null;
  /** The minimum time between points the run was started with. */
  intervalMs: number;
  batteryStart: BatterySample | null;
  /** The latest reading; at the end of the run it is the final one. */
  batteryLatest: BatterySample | null;
  /** The phone was plugged in at some reading: the drain figure is then not meaningful. */
  everCharging: boolean;
  pointCount: number;
  firstPointAt: number | null;
  lastPointAt: number | null;
  /** Gaps between consecutive points of at least `RECORDED_GAP_MS`, oldest first, capped. */
  gaps: BenchmarkGap[];
  /** The longest gap between consecutive points (any length). */
  maxGapMs: number;
};

/** Shorter gaps are not worth remembering. The screen filters the list by the user's threshold. */
export const RECORDED_GAP_MS = 60_000;
const MAX_RECORDED_GAPS = 500;

export function newBenchmarkSession(args: {
  tripId: string;
  startedAt: number;
  intervalMs: number;
  battery: { level: number | null; charging: boolean };
}): BenchmarkSession {
  const batteryStart = sample(args.startedAt, args.battery);
  return {
    tripId: args.tripId,
    startedAt: args.startedAt,
    endedAt: null,
    intervalMs: args.intervalMs,
    batteryStart,
    batteryLatest: batteryStart,
    everCharging: batteryStart?.charging ?? false,
    pointCount: 0,
    firstPointAt: null,
    lastPointAt: null,
    gaps: [],
    maxGapMs: 0,
  };
}

function sample(at: number, battery: { level: number | null; charging: boolean }) {
  return battery.level === null ? null : { at, level: battery.level, charging: battery.charging };
}

/**
 * Adds points by their times. Times that are not newer than the latest known point are ignored,
 * so points delivered twice (live event, then drain after a restart) count once.
 */
export function applyPointTimes(
  session: BenchmarkSession,
  times: readonly number[],
): BenchmarkSession {
  let { pointCount, firstPointAt, lastPointAt, maxGapMs } = session;
  let gaps = session.gaps;
  for (const t of [...times].sort((a, b) => a - b)) {
    if (lastPointAt !== null && t <= lastPointAt) continue;
    if (lastPointAt !== null) {
      const ms = t - lastPointAt;
      maxGapMs = Math.max(maxGapMs, ms);
      if (ms >= RECORDED_GAP_MS) {
        gaps = [...gaps, { fromT: lastPointAt, toT: t }].slice(-MAX_RECORDED_GAPS);
      }
    }
    firstPointAt ??= t;
    lastPointAt = t;
    pointCount += 1;
  }
  return { ...session, pointCount, firstPointAt, lastPointAt, maxGapMs, gaps };
}

export function applyBattery(
  session: BenchmarkSession,
  at: number,
  battery: { level: number | null; charging: boolean },
): BenchmarkSession {
  const latest = sample(at, battery);
  if (!latest) return session;
  return {
    ...session,
    batteryLatest: latest,
    everCharging: session.everCharging || latest.charging,
  };
}

export function finishBenchmark(session: BenchmarkSession, endedAt: number): BenchmarkSession {
  return { ...session, endedAt };
}

export type BenchmarkSummary = {
  elapsedMs: number;
  pointCount: number;
  /** Delay from start until the first point; null before one arrived. */
  firstPointDelayMs: number | null;
  /** The silence since the last point (or since the start when there is none) until now / the end. */
  silenceMs: number;
  maxGapMs: number;
  /** Gaps of at least `gapThresholdMs` between recorded points. */
  gaps: BenchmarkGap[];
  batteryStartPercent: number | null;
  batteryLatestPercent: number | null;
  /** Percentage points per hour; null until enough time passed. */
  drainPercentPerHour: number | null;
  everCharging: boolean;
};

export function summarizeBenchmark(
  session: BenchmarkSession,
  now: number,
  gapThresholdMs: number,
): BenchmarkSummary {
  const end = session.endedAt ?? now;
  const elapsedMs = Math.max(0, end - session.startedAt);
  const start = session.batteryStart;
  const latest = session.batteryLatest;
  return {
    elapsedMs,
    pointCount: session.pointCount,
    firstPointDelayMs:
      session.firstPointAt === null ? null : session.firstPointAt - session.startedAt,
    silenceMs: Math.max(0, end - (session.lastPointAt ?? session.startedAt)),
    maxGapMs: session.maxGapMs,
    gaps: session.gaps.filter((g) => g.toT - g.fromT >= gapThresholdMs),
    batteryStartPercent: start ? Math.round(start.level * 100) : null,
    batteryLatestPercent: latest ? Math.round(latest.level * 100) : null,
    drainPercentPerHour:
      start && latest
        ? drainPercentPerHour(start.level, latest.level, Math.max(0, latest.at - start.at))
        : null,
    everCharging: session.everCharging,
  };
}
