import { haversineMeters, type LatLng } from './geo';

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
