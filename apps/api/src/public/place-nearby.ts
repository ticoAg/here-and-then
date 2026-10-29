import {
  haversineMeters,
  ON_SITE_RADIUS_M,
  PLACE_NEARBY_MAX,
  PLACE_NEARBY_RADIUS_M,
  parsePlaceRef,
  pickPlaceName,
  privacyZoneBox,
  type LatLng,
  type PublicNearbyPlaceDto,
} from '@hereandthen/core';
import { and, eq, gte, isNotNull, isNull, lte, ne, or, sql } from 'drizzle-orm';

import { cloudPhotos, places, type Db } from '../db';

// 附近: other cached places within `PLACE_NEARBY_RADIUS_M` that have on-site photos. The photo
// counts are a cheap approximation of the page's own rule, not a copy of it: they are counted in
// SQL from the `pub_*` columns and the stored source columns (exact position, original GPS, known
// capture time, within the on-site radius by a flat-earth distance), without the serve-time
// check of the owners' privacy zones that the place's own page does. The `pub_*` columns are
// rewritten whenever a photo or the owner's zones change, so this can only differ for a moment.

/** Nearest places looked at; each needs one count query. */
export const NEARBY_CANDIDATES_MAX = 30;
/**
 * Rows read from the `places` box. They are the nearest by the flat-earth distance below, so a
 * dense box cannot push the closest places out of the read.
 */
const NEARBY_BOX_ROWS_MAX = 300;
const METERS_PER_DEGREE = 111_320;

/** On-site photos of a place by the SQL approximation described above. */
async function countOnSite(db: Db, place: LatLng): Promise<number> {
  const box = privacyZoneBox({ ...place, radiusM: ON_SITE_RADIUS_M + 25 });
  const mLat = METERS_PER_DEGREE;
  const mLng = METERS_PER_DEGREE * Math.cos((place.lat * Math.PI) / 180);
  const dy = sql`((${cloudPhotos.pubLat} - ${place.lat}) * ${mLat})`;
  const dx = sql`((${cloudPhotos.pubLng} - ${place.lng}) * ${mLng})`;
  const row = await db
    .select({ n: sql<number>`count(*)` })
    .from(cloudPhotos)
    .where(
      and(
        eq(cloudPhotos.pubVisible, true),
        eq(cloudPhotos.pubApprox, false),
        isNotNull(cloudPhotos.takenAt),
        // Not a user correction (a correction counts only when both coordinates are set).
        or(isNull(cloudPhotos.correctedLat), isNull(cloudPhotos.correctedLng)),
        gte(cloudPhotos.pubLat, box.south),
        lte(cloudPhotos.pubLat, box.north),
        gte(cloudPhotos.pubLng, box.west),
        lte(cloudPhotos.pubLng, box.east),
        sql`${dy} * ${dy} + ${dx} * ${dx} <= ${ON_SITE_RADIUS_M * ON_SITE_RADIUS_M}`,
      ),
    )
    .get();
  return row?.n ?? 0;
}

/** Nearest first, only places with at least one on-site photo, at most `PLACE_NEARBY_MAX`. */
export async function nearbyPlaces(
  db: Db,
  self: { providerId: string; lat: number; lng: number },
  language: string | readonly string[],
): Promise<PublicNearbyPlaceDto[]> {
  const box = privacyZoneBox({ lat: self.lat, lng: self.lng, radiusM: PLACE_NEARBY_RADIUS_M });
  const mLng = METERS_PER_DEGREE * Math.cos((self.lat * Math.PI) / 180);
  const dy = sql`((${places.lat} - ${self.lat}) * ${METERS_PER_DEGREE})`;
  const dx = sql`((${places.lng} - ${self.lng}) * ${mLng})`;
  const rows = await db
    .select()
    .from(places)
    .where(
      and(
        eq(places.provider, 'osm'),
        gte(places.lat, box.south),
        lte(places.lat, box.north),
        gte(places.lng, box.west),
        lte(places.lng, box.east),
        // Not the place itself (the page is of an `osm` place, so the provider is the same).
        ne(places.providerId, self.providerId),
      ),
    )
    // Nearest first (a squared flat-earth distance, the id as the tie-break) before the limit.
    .orderBy(sql`${dy} * ${dy} + ${dx} * ${dx}`, places.providerId)
    .limit(NEARBY_BOX_ROWS_MAX)
    .all();

  const candidates = rows
    // Rows nobody should have (a bad id from an older version) never reach the list.
    .filter((row) => parsePlaceRef(row.provider, row.providerId) !== null)
    .map((row) => ({ row, distanceM: haversineMeters(self, row) }))
    .filter((c) => c.distanceM <= PLACE_NEARBY_RADIUS_M)
    .sort((a, b) => a.distanceM - b.distanceM || a.row.providerId.localeCompare(b.row.providerId))
    .slice(0, NEARBY_CANDIDATES_MAX);
  const counts = await Promise.all(candidates.map((c) => countOnSite(db, c.row)));

  const nearby: PublicNearbyPlaceDto[] = [];
  candidates.forEach((c, i) => {
    const photoCount = counts[i] ?? 0;
    if (photoCount === 0) return;
    nearby.push({
      provider: c.row.provider,
      providerId: c.row.providerId,
      name: pickPlaceName(c.row.names, language),
      names: c.row.names,
      kind: c.row.kind,
      lat: c.row.lat,
      lng: c.row.lng,
      distanceM: Math.round(c.distanceM),
      photoCount,
    });
  });
  return nearby.slice(0, PLACE_NEARBY_MAX);
}
