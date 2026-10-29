import { haversineMeters } from './geo';
import { normalizeHeading } from './heading';
import type { GeoBox } from './map-view';
import { privacyZoneBox } from './privacy';

// 同机位对比 (docs/tech-stack.md 7.4, decision 10): other public photos taken from (almost) the
// same spot in (almost) the same direction as a given photo.

export const SAME_SPOT_RADIUS_M = 50;
export const SAME_SPOT_HEADING_TOLERANCE_DEG = 20;

/** What the comparison reads of a public photo. */
export type SpotPhoto = {
  lat: number;
  lng: number;
  /** The position is a ~500 m cell centre: never comparable. */
  approx: boolean;
  headingDeg: number | null;
};

/** The smaller angle between two headings, 0 to 180. */
export function headingDifferenceDeg(a: number, b: number): number {
  const d = Math.abs(normalizeHeading(a) - normalizeHeading(b));
  return d > 180 ? 360 - d : d;
}

/** Only photos with an exact position and a known heading can be compared (decision 10). */
export function canCompareSameSpot(photo: SpotPhoto): boolean {
  return !photo.approx && photo.headingDeg != null && Number.isFinite(photo.headingDeg);
}

/**
 * Whether `other` was taken from the same spot as `base`: both comparable, within
 * `SAME_SPOT_RADIUS_M`, and headings within `SAME_SPOT_HEADING_TOLERANCE_DEG` (both limits
 * inclusive). The comparison is symmetric.
 */
export function isSameSpot(base: SpotPhoto, other: SpotPhoto): boolean {
  if (!canCompareSameSpot(base) || !canCompareSameSpot(other)) return false;
  if (haversineMeters(base, other) > SAME_SPOT_RADIUS_M) return false;
  return (
    headingDifferenceDeg(base.headingDeg as number, other.headingDeg as number) <=
    SAME_SPOT_HEADING_TOLERANCE_DEG
  );
}

/** A box that holds every photo `isSameSpot` could match, for the database pre-filter; null if `base` is not comparable. */
export function sameSpotBox(base: SpotPhoto): GeoBox | null {
  if (!canCompareSameSpot(base)) return null;
  return privacyZoneBox({ lat: base.lat, lng: base.lng, radiusM: SAME_SPOT_RADIUS_M });
}
