import { haversineMeters, type LatLng } from './geo';
import { headingSector, headingStats, type HeadingSector } from './heading';
import { seasonOf, timeOfDaySlot, type TimeSlot } from './solar';

// Which public photos belong on a place page, and how the page filters them (docs/tech-stack.md
// 7.4, decisions 7 and 8). Pure: the Worker applies it to stored rows, the app uses the same
// types for the filter chips.

/** A photo counts as taken at a place when it was shot within this distance of the POI (decision 7). */
export const ON_SITE_RADIUS_M = 150;

/** What decides whether a public photo is an on-site photo of a place. */
export type OnSiteCandidate = {
  /** The photo's public position (the original GPS when `positionCorrected` is false). */
  lat: number | null;
  lng: number | null;
  /** The public position was snapped to the ~500 m grid. */
  approx: boolean;
  /** The user corrected the position, so it no longer comes from the original GPS. */
  positionCorrected: boolean;
  /** Capture time (UTC ms); null when the photo has none. */
  takenAt: number | null;
};

/** The user's correction counts only when it is complete, like `computePublicFields` reads it. */
export function isPositionCorrected(row: {
  correctedLat: number | null;
  correctedLng: number | null;
}): boolean {
  return row.correctedLat != null && row.correctedLng != null;
}

/**
 * Decision 7: a public photo is an on-site photo of a POI when its location precision is exact,
 * its position is the original GPS (not a user correction), its capture time is known, and the
 * position is within `ON_SITE_RADIUS_M` of the POI. Approximate-location photos never qualify.
 */
export function isOnSitePhoto(photo: OnSiteCandidate, poi: LatLng): boolean {
  if (photo.approx || photo.positionCorrected) return false;
  if (photo.lat == null || photo.lng == null || photo.takenAt == null) return false;
  return haversineMeters({ lat: photo.lat, lng: photo.lng }, poi) <= ON_SITE_RADIUS_M;
}

// ---- filters -------------------------------------------------------------------------------------

/** 最近 30 天 / 同一季节 / 全部. */
export const PLACE_RANGES = ['recent30d', 'season', 'all'] as const;
export type PlaceRange = (typeof PLACE_RANGES)[number];
export const RECENT_RANGE_MS = 30 * 86_400_000;

export type PlacePhotoFilter = {
  range: PlaceRange;
  /** Only photos of this time of day; null = any. */
  slot: TimeSlot | null;
};

export const DEFAULT_PLACE_FILTER: PlacePhotoFilter = { range: 'all', slot: null };

/**
 * The time-of-day slot is derived from the full capture time, which an owner who chose date
 * precision did not publish. To keep that choice, photos with date precision never match a slot
 * filter (they still match "any time"). The filter reads only what the photo shows in public
 * (`FilterablePhoto`), so there is no way to filter by a hidden time of day.
 */
export const SLOT_FILTER_NEEDS_MINUTE_TIME = true;

/** What the filter reads of a photo: its PUBLIC time, never the stored one. */
export type FilterablePhoto = {
  lat: number;
  lng: number;
  /** The published capture time (UTC ms, already cut to the minute); null for date precision. */
  takenAt: number | null;
  takenOffsetMin: number | null;
  /** The published local day, `YYYY-MM-DD`; null when the photo has no public capture time. */
  takenDate: string | null;
};

const DAY_MS = 86_400_000;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/** UTC midnight of a `YYYY-MM-DD` day; null when it is not one. */
function dayStartMs(date: string | null): number | null {
  const m = date ? DATE_PATTERN.exec(date) : null;
  if (!m) return null;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Whether a photo passes the place page's filter at `nowMs`. The filter sees what the public
 * sees. With a published minute time: `recent30d` is taken within 30 days before now, `season`
 * is the month of the photo's own local time, and the slot comes from the sun at the photo's
 * position and time (`timeOfDaySlot`). With date precision only the local day counts, at day
 * granularity: `recent30d` is a day from 30 days before the current UTC day up to that day,
 * `season` is the month of that day, and a slot never
 * matches. So the answer changes at midnight, whatever time of day the photo was taken. `all`
 * passes any photo; a photo without a public capture time passes only `all` with no slot.
 */
export function matchesPlaceFilter(
  photo: FilterablePhoto,
  place: LatLng,
  filter: PlacePhotoFilter,
  nowMs: number,
): boolean {
  const dayMs = photo.takenAt == null ? dayStartMs(photo.takenDate) : null;
  if (photo.takenAt == null && dayMs === null) {
    return filter.range === 'all' && filter.slot === null;
  }

  if (filter.range === 'recent30d') {
    if (photo.takenAt != null) {
      if (photo.takenAt > nowMs || photo.takenAt < nowMs - RECENT_RANGE_MS) return false;
    } else if (dayMs !== null) {
      const today = Math.floor(nowMs / DAY_MS) * DAY_MS;
      if (dayMs > today || dayMs < today - RECENT_RANGE_MS) return false;
    }
  }
  if (filter.range === 'season') {
    const season =
      photo.takenAt != null
        ? seasonOf(place.lat, photo.takenAt, photo.takenOffsetMin)
        : // Noon of the local day: the month is the photo's local one.
          seasonOf(place.lat, (dayMs ?? 0) + DAY_MS / 2);
    if (season !== seasonOf(place.lat, nowMs)) return false;
  }
  if (filter.slot !== null) {
    if (photo.takenAt == null) return false;
    if (timeOfDaySlot({ lat: photo.lat, lng: photo.lng }, photo.takenAt) !== filter.slot) {
      return false;
    }
  }
  return true;
}

// ---- heading distribution ------------------------------------------------------------------------

export type PlaceHeadings = {
  /** Counts per sector, clockwise from north (N, NE, E, SE, S, SW, W, NW). */
  buckets: number[];
  /** Photos without a public heading. */
  unknown: number;
  /** Photos with a heading. */
  known: number;
  /** The busiest sector ("多数照片朝西拍"); null when no photo has a heading. Ties go to the first. */
  dominant: HeadingSector | null;
};

/** The 8-sector distribution of where photos of a place point (the compass on the place page). */
export function placeHeadings(headings: Iterable<number | null | undefined>): PlaceHeadings {
  const { buckets, unknown } = headingStats(headings);
  const known = buckets.reduce((a, b) => a + b, 0);
  let best = 0;
  let dominant: HeadingSector | null = null;
  for (let i = 0; i < buckets.length; i++) {
    const count = buckets[i] ?? 0;
    if (count > best) {
      best = count;
      dominant = headingSector(i * 45);
    }
  }
  return { buckets, unknown, known, dominant };
}
