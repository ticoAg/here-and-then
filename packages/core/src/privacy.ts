import { haversineMeters, type LatLng } from './geo';
import type { GeoBox } from './map-view';

export type PrivacyZone = LatLng & { radiusM: number };

/** True when the point is inside the zone. A point exactly on the radius counts as inside. */
export function isInPrivacyZone(point: LatLng, zone: PrivacyZone): boolean {
  return haversineMeters(point, zone) <= zone.radiusM;
}

/**
 * True when the point is inside any zone. Callers pass the corrected coordinate when the user has
 * corrected the location, otherwise the original one.
 */
export function isInAnyPrivacyZone(point: LatLng, zones: readonly PrivacyZone[]): boolean {
  return zones.some((z) => isInPrivacyZone(point, z));
}

const METERS_PER_DEGREE_LAT_MIN = 110_000; // a little below the real 111.2 km, so boxes err large

/**
 * A box that contains the whole zone, for a cheap database pre-filter before the exact distance
 * test. It is a little larger than the circle. Near a pole, or where the zone crosses the
 * antimeridian, the longitude range becomes the full circle of longitudes (`west > east` is
 * not used) so the box never misses a point.
 */
export function privacyZoneBox(zone: PrivacyZone): GeoBox {
  const dLat = zone.radiusM / METERS_PER_DEGREE_LAT_MIN;
  const south = Math.max(-90, zone.lat - dLat);
  const north = Math.min(90, zone.lat + dLat);
  const widest = Math.max(Math.abs(south), Math.abs(north));
  const cos = Math.cos((widest * Math.PI) / 180);
  const dLng = widest >= 89.9 || cos < 1e-6 ? 360 : dLat / cos;
  const west = zone.lng - dLng;
  const east = zone.lng + dLng;
  if (dLng >= 180 || west < -180 || east > 180) return { south, north, west: -180, east: 180 };
  return { south, north, west, east };
}
