import type { LatLng } from './geo';
import { normalizeHeading } from './heading';

// Local-time helpers and suggested locations for photos without GPS (spec 「元数据规则」): the
// photo with a position that was taken closest in time on the same local day. Pure functions;
// the fix screen decides when to apply anything (only after the user confirms).

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

/**
 * Two instants on the same local day differ by less than 24 h plus the spread of real UTC
 * offsets (-12:00 to +14:00, 26 h). Rounded up to a whole number of hours.
 */
export const SAME_DAY_MAX_GAP_MS = 50 * HOUR_MS;

/**
 * A photo as the suggestion logic sees it. `lat` and `lng` are the effective position (the
 * user's correction, else the original's); both null when the photo has none.
 */
export type TimedPhoto = {
  id: string;
  /** UTC milliseconds. Photos without a capture time are never grouped or suggested. */
  takenAt: number | null;
  /** OffsetTimeOriginal in minutes east of UTC; null when the file does not record it. */
  takenOffsetMin: number | null;
  lat: number | null;
  lng: number | null;
  placeName?: string | null;
};

export type LocalTimeOptions = {
  /**
   * Offset to assume for photos that record none, in minutes east of UTC. The caller passes the
   * device's current offset (`-new Date().getTimezoneOffset()`). Default 0 (UTC) keeps the
   * function deterministic.
   */
  fallbackOffsetMin?: number;
};

/** Calendar parts of a capture time in its own offset (the wall clock of where it was taken). */
export type LocalParts = {
  year: number;
  month: number; // 1-12
  day: number;
  hour: number;
  minute: number;
  second: number;
  /** 0 = Sunday. */
  weekday: number;
  /** The offset that was applied, in minutes east of UTC. */
  offsetMin: number;
};

/** The wall-clock parts of `takenAt` in `takenOffsetMin` (or the fallback offset). */
export function localParts(
  takenAt: number,
  takenOffsetMin: number | null,
  { fallbackOffsetMin = 0 }: LocalTimeOptions = {},
): LocalParts {
  const offsetMin = takenOffsetMin ?? fallbackOffsetMin;
  // Shift the instant so that the UTC getters read the local wall clock.
  const d = new Date(takenAt + offsetMin * MINUTE_MS);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
    second: d.getUTCSeconds(),
    weekday: d.getUTCDay(),
    offsetMin,
  };
}

const pad = (n: number, width = 2) => String(n).padStart(width, '0');

/** `2026-10-03` for the local day of a capture time. */
export function localDayKey(
  takenAt: number,
  takenOffsetMin: number | null,
  options?: LocalTimeOptions,
): string {
  const p = localParts(takenAt, takenOffsetMin, options);
  return `${pad(p.year, 4)}-${pad(p.month)}-${pad(p.day)}`;
}

/** `2026-10-03 16:42:18`, the wall clock where the photo was taken. */
export function formatLocalDateTime(
  takenAt: number,
  takenOffsetMin: number | null,
  options?: LocalTimeOptions,
): string {
  const p = localParts(takenAt, takenOffsetMin, options);
  return `${pad(p.year, 4)}-${pad(p.month)}-${pad(p.day)} ${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}`;
}

/** `UTC+08:00`, `UTC-03:30`, `UTC+00:00`. */
export function formatUtcOffset(offsetMin: number): string {
  const sign = offsetMin < 0 ? '-' : '+';
  const abs = Math.abs(Math.round(offsetMin));
  return `UTC${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

const COMPASS_8 = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const;
export type Compass8 = (typeof COMPASS_8)[number];

/** The 8-point compass name of a heading; the UI translates it. */
export function compass8(deg: number): Compass8 {
  const i = Math.round(normalizeHeading(deg) / 45) % 8;
  return COMPASS_8[i] as Compass8;
}

/** Latitude/longitude as `30.25934° N, 120.15172° E` (5 decimals, about 1 m). */
export function formatCoordinates(p: LatLng): string {
  const lat = `${Math.abs(p.lat).toFixed(5)}° ${p.lat < 0 ? 'S' : 'N'}`;
  const lng = `${Math.abs(p.lng).toFixed(5)}° ${p.lng < 0 ? 'W' : 'E'}`;
  return `${lat}, ${lng}`;
}

/** True for WGS-84 coordinates that are finite and inside the valid ranges. */
export function isValidLatLng(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

type Located = TimedPhoto & { lat: number; lng: number; takenAt: number };

const isLocated = (p: TimedPhoto): p is Located =>
  p.lat != null && p.lng != null && p.takenAt != null;

export type LocationSuggestion = {
  /** The photo the position comes from. */
  fromPhotoId: string;
  lat: number;
  lng: number;
  placeName: string | null;
  /** The source photo's capture time (UTC ms) and offset, for "同一天 15:08 的照片". */
  fromTakenAt: number;
  fromTakenOffsetMin: number | null;
  /** Time between the two photos, always >= 0. */
  gapMs: number;
};

/**
 * The position of the photo with a location that was taken closest in time to `target` on the
 * same local day, or null. "Same local day" respects each photo's own `takenOffsetMin`, so a
 * trip across time zones groups by where each photo was taken. Ties go to the earlier photo,
 * then to the smaller id, so the result is stable.
 *
 * `candidates` may contain the target and photos of other days; both are ignored.
 */
export function suggestLocation(
  target: Pick<TimedPhoto, 'id' | 'takenAt' | 'takenOffsetMin'>,
  candidates: Iterable<TimedPhoto>,
  options?: LocalTimeOptions,
): LocationSuggestion | null {
  if (target.takenAt == null) return null;
  const day = localDayKey(target.takenAt, target.takenOffsetMin, options);
  let best: { p: Located; gap: number } | null = null;
  for (const p of candidates) {
    if (p.id === target.id || !isLocated(p)) continue;
    if (localDayKey(p.takenAt, p.takenOffsetMin, options) !== day) continue;
    const gap = Math.abs(p.takenAt - target.takenAt);
    if (
      best === null ||
      gap < best.gap ||
      (gap === best.gap &&
        (p.takenAt < best.p.takenAt || (p.takenAt === best.p.takenAt && p.id < best.p.id)))
    ) {
      best = { p, gap };
    }
  }
  if (!best) return null;
  return {
    fromPhotoId: best.p.id,
    lat: best.p.lat,
    lng: best.p.lng,
    placeName: best.p.placeName?.trim() || null,
    fromTakenAt: best.p.takenAt,
    fromTakenOffsetMin: best.p.takenOffsetMin,
    gapMs: best.gap,
  };
}

/**
 * The photos "of the same group" as `anchor`, which the fix screen offers to correct together:
 * same local day, no position, and not one of `excludeIds` (the photos being edited). The group
 * is deliberately plain: a day is what a person means by "that outing", and the count is shown
 * before anything is applied.
 */
export function sameDayWithoutLocation(
  anchor: Pick<TimedPhoto, 'takenAt' | 'takenOffsetMin'>,
  photos: Iterable<TimedPhoto>,
  excludeIds: Iterable<string> = [],
  options?: LocalTimeOptions,
): TimedPhoto[] {
  if (anchor.takenAt == null) return [];
  const day = localDayKey(anchor.takenAt, anchor.takenOffsetMin, options);
  const exclude = new Set(excludeIds);
  const out: TimedPhoto[] = [];
  for (const p of photos) {
    if (exclude.has(p.id) || p.takenAt == null || (p.lat != null && p.lng != null)) continue;
    if (localDayKey(p.takenAt, p.takenOffsetMin, options) === day) out.push(p);
  }
  return out;
}

/**
 * A UTC range that surely contains every photo taken on the same local day as `takenAt`,
 * whatever offsets the photos record. Use it to bound the query for candidates.
 */
export function sameDayWindow(takenAt: number): { from: number; to: number } {
  return { from: takenAt - SAME_DAY_MAX_GAP_MS, to: takenAt + SAME_DAY_MAX_GAP_MS };
}
