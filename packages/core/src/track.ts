import { haversineMeters } from './geo';

/** The part of a recorded point the route helpers need. */
export type TrackSample = { t: number; lat: number; lng: number };

/** Length of the route through the points, in meters, in the order given. */
export function trackLengthM(points: readonly TrackSample[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (a && b) total += haversineMeters(a, b);
  }
  return total;
}

/**
 * Splits a track (sorted by time) into continuous pieces wherever two consecutive points are more
 * than `maxGapMs` apart. A route drawn through a gap would be a straight line over ground that was
 * never recorded (phone off, recording paused, service killed), so the map draws pieces.
 */
export function splitTrackSegments<T extends TrackSample>(
  points: readonly T[],
  maxGapMs: number,
): T[][] {
  const segments: T[][] = [];
  let current: T[] = [];
  for (const point of points) {
    const last = current[current.length - 1];
    if (last && point.t - last.t > maxGapMs) {
      segments.push(current);
      current = [];
    }
    current.push(point);
  }
  if (current.length > 0) segments.push(current);
  return segments;
}

export type TimeGap = { fromT: number; toT: number; ms: number };

/**
 * The gaps of at least `minGapMs` between consecutive times (ascending). `previousT` is the time
 * of the point before the first one, when the list continues an earlier one.
 */
export function findGaps(
  times: readonly number[],
  minGapMs: number,
  previousT: number | null = null,
): TimeGap[] {
  const gaps: TimeGap[] = [];
  let prev = previousT;
  for (const t of times) {
    if (prev !== null && t - prev >= minGapMs) gaps.push({ fromT: prev, toT: t, ms: t - prev });
    prev = t;
  }
  return gaps;
}

/**
 * Battery use in percentage points per hour, from two readings (0 to 1) taken `elapsedMs` apart.
 * Null when a reading is missing or too little time has passed for the figure to mean anything
 * (the battery level has 1% resolution). Negative when the phone charged.
 */
export function drainPercentPerHour(
  startLevel: number | null,
  endLevel: number | null,
  elapsedMs: number,
): number | null {
  if (startLevel === null || endLevel === null || elapsedMs < MIN_DRAIN_WINDOW_MS) return null;
  return ((startLevel - endLevel) * 100) / (elapsedMs / 3_600_000);
}

const MIN_DRAIN_WINDOW_MS = 10 * 60_000;

/** Brands the battery guide has instructions for; `generic` is stock Android and everything else. */
export type BatteryGuideBrand =
  'xiaomi' | 'huawei' | 'oppo' | 'vivo' | 'samsung' | 'oneplus' | 'generic';

export const BATTERY_GUIDE_BRANDS: readonly BatteryGuideBrand[] = [
  'xiaomi',
  'huawei',
  'oppo',
  'vivo',
  'samsung',
  'oneplus',
  'generic',
];

// `Build.MANUFACTURER` values (lowercase) per guide. Sub-brands share the system of their parent:
// Redmi and POCO run Xiaomi's HyperOS/MIUI, Honor ran Huawei's EMUI/Magic UI, realme runs an
// OPPO-based ColorOS skin, iQOO runs vivo's OriginOS/Funtouch.
const MANUFACTURERS: Record<Exclude<BatteryGuideBrand, 'generic'>, readonly string[]> = {
  xiaomi: ['xiaomi', 'redmi', 'poco', 'blackshark'],
  huawei: ['huawei', 'honor'],
  oppo: ['oppo', 'realme'],
  vivo: ['vivo', 'iqoo'],
  samsung: ['samsung'],
  oneplus: ['oneplus'],
};

/** The guide that fits a device, from `BatteryOptimization.manufacturer`. */
export function batteryGuideBrand(manufacturer: string | null): BatteryGuideBrand {
  const key = manufacturer?.trim().toLowerCase();
  if (!key) return 'generic';
  for (const [brand, names] of Object.entries(MANUFACTURERS)) {
    if (names.includes(key)) return brand as BatteryGuideBrand;
  }
  return 'generic';
}
