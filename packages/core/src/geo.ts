export type LatLng = { lat: number; lng: number };

const EARTH_RADIUS_M = 6_371_008.8; // IUGG mean Earth radius

const toRad = (deg: number) => (deg * Math.PI) / 180;

/** Great-circle distance in meters between two WGS-84 points. */
export function haversineMeters(a: LatLng, b: LatLng): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  // Clamp: rounding can push h marginally above 1 for antipodal points.
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}
