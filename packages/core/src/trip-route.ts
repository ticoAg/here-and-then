import { haversineMeters, type LatLng } from './geo';
import { splitTrackSegments, trackLengthM } from './track';
import { runtimeOffsetMinAt } from './timeline';
import { tripDayNumber } from './trip-day';

// The route of a trip (spec 「事件视图与路线」): the recorded track when there is one, else straight
// lines from event to event, cut into one segment per day so the map can highlight a day.
// Pure functions; the trip screen feeds them from the database.

export type RouteEvent = {
  /** Time order in the trip (`events.orderIndex`). */
  orderIndex: number;
  /** 1-based day of the trip. */
  day: number;
  /** Null for an event without any position: it has no place on the route. */
  center: LatLng | null;
};

export type RouteTrackSample = {
  /** UTC milliseconds of the fix. */
  t: number;
  lat: number;
  lng: number;
  /** Horizontal accuracy radius in meters, when known. */
  accuracyM?: number | null;
};

export type RouteSegment = {
  /** 1-based day of the trip. */
  day: number;
  /** `track`: the recorded fixes (thinned); `events`: lines between event centers. */
  source: 'track' | 'events';
  points: LatLng[];
};

export type RouteOptions = {
  /** Fixes less accurate than this are ignored. Default 100 m. */
  maxAccuracyM?: number;
  /** A fix closer than this to the last kept one is dropped (standing still). Default 5 m. */
  minStepM?: number;
  /** Douglas-Peucker tolerance for drawing. Default 8 m. */
  simplifyToleranceM?: number;
  /** Hard cap of drawn points per day, by even sampling. Default 800. */
  maxPointsPerDay?: number;
  /** A pause longer than this ends a piece of the track (phone off, recording stopped). Default 15 minutes. */
  maxTrackGapMs?: number;
  /** The device's UTC offset in minutes east at an instant, to cut the track into days. */
  deviceOffsetMinAt?: (epochMs: number) => number;
};

export type TripRoute = {
  segments: RouteSegment[];
  /** Length of the route in meters: track length where tracked, event-to-event lines elsewhere. */
  distanceM: number;
};

/** Length of a polyline in meters. */
export function pathLengthM(points: readonly LatLng[]): number {
  let sum = 0;
  for (let i = 1; i < points.length; i++) sum += haversineMeters(points[i - 1]!, points[i]!);
  return sum;
}

/**
 * Builds the route of a trip. For each day: with at least two usable fixes that day, the track;
 * otherwise the lines through the centers of that day's events, starting at the last event of the
 * earlier day so the days join up. A day with nothing to draw has no segment.
 */
export function buildTripRoute(args: {
  tripStartMs: number;
  events: readonly RouteEvent[];
  track: readonly RouteTrackSample[];
  options?: RouteOptions;
}): TripRoute {
  const o = args.options ?? {};
  const maxAccuracyM = o.maxAccuracyM ?? 100;
  const minStepM = o.minStepM ?? 5;
  const tolerance = o.simplifyToleranceM ?? 8;
  const maxPoints = o.maxPointsPerDay ?? 800;
  const maxGapMs = o.maxTrackGapMs ?? 15 * 60_000;
  const deviceOffset = o.deviceOffsetMinAt ?? runtimeOffsetMinAt;

  // Track fixes by day, thinned so standing still does not add length.
  type Fix = LatLng & { t: number };
  const byDay = new Map<number, Fix[]>();
  const fixes = args.track
    .filter(
      (s) =>
        Number.isFinite(s.t) &&
        Number.isFinite(s.lat) &&
        Number.isFinite(s.lng) &&
        (s.accuracyM == null || s.accuracyM <= maxAccuracyM),
    )
    .sort((a, b) => a.t - b.t);
  const lastKept = new Map<number, Fix>();
  for (const s of fixes) {
    const day = tripDayNumber(args.tripStartMs, s.t, deviceOffset(s.t));
    const p = { t: s.t, lat: s.lat, lng: s.lng };
    const last = lastKept.get(day);
    if (last && haversineMeters(last, p) < minStepM) continue;
    lastKept.set(day, p);
    const list = byDay.get(day);
    if (list) list.push(p);
    else byDay.set(day, [p]);
  }

  const eventsByDay = new Map<number, LatLng[]>();
  const placed = args.events
    .filter((e): e is RouteEvent & { center: LatLng } => e.center !== null)
    .sort((a, b) => a.orderIndex - b.orderIndex);
  for (const e of placed) {
    const list = eventsByDay.get(e.day);
    if (list) list.push(e.center);
    else eventsByDay.set(e.day, [e.center]);
  }

  const days = [...new Set([...byDay.keys(), ...eventsByDay.keys()])].sort((a, b) => a - b);
  const segments: RouteSegment[] = [];
  let distanceM = 0;
  let previousEnd: LatLng | null = null;
  for (const day of days) {
    const tracked = byDay.get(day);
    const centers = eventsByDay.get(day) ?? [];
    if (tracked && tracked.length >= 2) {
      // A gap in the recording cuts the line: no straight line over ground that was not recorded.
      for (const piece of splitTrackSegments(tracked, maxGapMs)) {
        if (piece.length < 2) continue;
        distanceM += trackLengthM(piece);
        segments.push({
          day,
          source: 'track',
          points: capPoints(simplify(piece, tolerance), maxPoints).map(toLatLng),
        });
      }
      previousEnd = toLatLng(tracked[tracked.length - 1]!);
      continue;
    }
    const points = previousEnd ? [previousEnd, ...centers] : [...centers];
    if (points.length >= 2) {
      distanceM += pathLengthM(points);
      segments.push({ day, source: 'events', points });
    }
    if (centers.length > 0) previousEnd = centers[centers.length - 1]!;
  }
  return { segments, distanceM };
}

const toLatLng = (p: LatLng): LatLng => ({ lat: p.lat, lng: p.lng });

/** Even sampling down to `max` points, keeping the first and the last. */
function capPoints(points: LatLng[], max: number): LatLng[] {
  if (points.length <= max || max < 2) return points;
  const out: LatLng[] = [];
  const step = (points.length - 1) / (max - 1);
  for (let i = 0; i < max; i++) out.push(points[Math.round(i * step)]!);
  return out;
}

/** Douglas-Peucker on a local flat projection, iterative. Keeps the first and the last point. */
export function simplify(points: readonly LatLng[], toleranceM: number): LatLng[] {
  if (points.length <= 2 || toleranceM <= 0) return [...points];
  const lat0 = points[0]!.lat;
  const kx = 111_320 * Math.cos((lat0 * Math.PI) / 180);
  const ky = 110_540;
  const xy = points.map((p) => ({ x: p.lng * kx, y: p.lat * ky }));
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [from, to] = stack.pop()!;
    const a = xy[from]!;
    const b = xy[to]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    let worst = -1;
    let worstD = toleranceM;
    for (let i = from + 1; i < to; i++) {
      const p = xy[i]!;
      let d: number;
      if (len2 === 0) d = Math.hypot(p.x - a.x, p.y - a.y);
      else {
        const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
        d = Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
      }
      if (d > worstD) {
        worstD = d;
        worst = i;
      }
    }
    if (worst >= 0) {
      keep[worst] = 1;
      stack.push([from, worst], [worst, to]);
    }
  }
  return points.filter((_, i) => keep[i] === 1);
}

export type Projected = { x: number; y: number };

/**
 * Fits points into a `width` x `height` box with `padding` on each side, keeping the aspect
 * ratio (equirectangular, longitude scaled by cos(latitude)). For the miniature route of the
 * trips page. A single point, or all points equal, lands in the middle. y grows downward.
 */
export function projectToBox(
  points: readonly LatLng[],
  box: { width: number; height: number; padding: number },
): Projected[] {
  if (points.length === 0) return [];
  let south = Infinity;
  let north = -Infinity;
  let west = Infinity;
  let east = -Infinity;
  for (const p of points) {
    south = Math.min(south, p.lat);
    north = Math.max(north, p.lat);
    west = Math.min(west, p.lng);
    east = Math.max(east, p.lng);
  }
  const kx = Math.cos((((south + north) / 2) * Math.PI) / 180);
  const spanX = (east - west) * kx;
  const spanY = north - south;
  const innerW = box.width - 2 * box.padding;
  const innerH = box.height - 2 * box.padding;
  const scale = spanX === 0 && spanY === 0 ? 0 : Math.min(innerW / spanX, innerH / spanY);
  const usedW = spanX * scale;
  const usedH = spanY * scale;
  const left = box.padding + (innerW - usedW) / 2;
  const top = box.padding + (innerH - usedH) / 2;
  return points.map((p) => ({
    x: left + (p.lng - west) * kx * scale,
    y: top + (north - p.lat) * scale,
  }));
}
