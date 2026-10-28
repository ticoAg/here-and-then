import { sql } from 'drizzle-orm';
import { photoRecords } from './schema';

// What the app shows and filters by is the user's correction when there is one, else the value
// read from the original. The EXIF columns are never overwritten by a correction.
//
// Latitude and longitude are one value: a correction applies only when both are set, so a
// half-filled correction can never mix with the original's other coordinate.

const c = photoRecords;

type LocationFields = {
  lat: number | null;
  lng: number | null;
  correctedLat: number | null;
  correctedLng: number | null;
};

/** The position to show: the correction if complete, else the original's, else null. */
export function effectiveLocation(
  p: LocationFields,
): { lat: number; lng: number; corrected: boolean } | null {
  if (p.correctedLat != null && p.correctedLng != null) {
    return { lat: p.correctedLat, lng: p.correctedLng, corrected: true };
  }
  if (p.lat != null && p.lng != null) return { lat: p.lat, lng: p.lng, corrected: false };
  return null;
}

/** The heading to show, degrees clockwise from north; null when unknown. */
export function effectiveHeading(p: {
  headingDeg: number | null;
  correctedHeadingDeg: number | null;
}): number | null {
  return p.correctedHeadingDeg ?? p.headingDeg ?? null;
}

const useCorrection = sql`${c.correctedLat} IS NOT NULL AND ${c.correctedLng} IS NOT NULL`;

/** SQL twin of `effectiveLocation().lat`. */
export const effectiveLatSql = sql<
  number | null
>`CASE WHEN ${useCorrection} THEN ${c.correctedLat} ELSE ${c.lat} END`;
/** SQL twin of `effectiveLocation().lng`. */
export const effectiveLngSql = sql<
  number | null
>`CASE WHEN ${useCorrection} THEN ${c.correctedLng} ELSE ${c.lng} END`;
/** SQL twin of `effectiveHeading`. */
export const effectiveHeadingSql = sql<
  number | null
>`coalesce(${c.correctedHeadingDeg}, ${c.headingDeg})`;
/** True when the photo has a position (corrected or original). */
export const hasLocationSql = sql`${effectiveLatSql} IS NOT NULL AND ${effectiveLngSql} IS NOT NULL`;
