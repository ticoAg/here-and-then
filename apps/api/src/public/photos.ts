import {
  boxContains,
  effectivePublicSize,
  PUBLIC_DISPLAY_LONG_EDGE,
  PUBLIC_PHOTOS_DEFAULT_LIMIT,
  type GeoBox,
  type PublicPhotoDto,
  type PublicPhotosQuery,
  type PublicPhotosResponse,
  type PublicSize,
  type ReplicaQuality,
} from '@hereandthen/core';
import { and, asc, desc, eq, gte, isNotNull, or, sql, type SQL } from 'drizzle-orm';

import { cloudPhotos, user, type Db } from '../db';
import { loadZonesByOwner, publicFieldsOf } from './visibility';

// `GET /public/photos`: the photos on the public map inside a box. The `pub_*` columns are the
// prefilter (area, date, direction, order); the DTO of each photo is built at serve time from
// the exact stored columns and the owner's current zones by `computePublicFields` (see
// ./visibility.ts), so a stale `pub_*` column cannot leak and a response only holds public values.

/** `YYYY-MM-DD` of the UTC day of an instant, the form of `pub_taken_date`. */
export function utcDay(ms: number): string {
  // Clamped to the years 0000 to 9999 (the form has four digits); never an invalid `Date`.
  const clamped = Number.isFinite(ms)
    ? Math.min(253_402_300_799_999, Math.max(-62_167_219_200_000, ms))
    : 0;
  return new Date(clamped).toISOString().slice(0, 10);
}

/** Longitude condition of a box; `west > east` crosses the antimeridian. */
function lngInside(box: GeoBox): SQL {
  return box.west <= box.east
    ? and(gte(cloudPhotos.pubLng, box.west), sql`${cloudPhotos.pubLng} <= ${box.east}`)!
    : or(gte(cloudPhotos.pubLng, box.west), sql`${cloudPhotos.pubLng} <= ${box.east}`)!;
}

/** The conditions every public photo query shares: visible, inside the box, and the filters. */
export function publicPhotoFilter(query: PublicPhotosQuery): SQL {
  const { bbox } = query;
  const conditions: (SQL | undefined)[] = [
    eq(cloudPhotos.pubVisible, true),
    gte(cloudPhotos.pubLat, bbox.south),
    sql`${cloudPhotos.pubLat} <= ${bbox.north}`,
    lngInside(bbox),
    // `since` keeps photos taken on or after that UTC day; photos without a date are left out.
    query.since !== undefined ? gte(cloudPhotos.pubTakenDate, utcDay(query.since)) : undefined,
    query.headingOnly ? isNotNull(cloudPhotos.pubHeadingDeg) : undefined,
  ];
  return and(...conditions)!;
}

/**
 * Pixel size of the `display` variant. The Images transform applies the EXIF rotation, so a
 * rotated-by-90 photo swaps its stored width and height; the long edge is capped when the public
 * gets the 2048 px version. 0 x 0 when the size is unknown.
 */
export function displaySize(photo: {
  width: number | null;
  height: number | null;
  orientation: number | null;
  publicSize: PublicSize | null;
  replicaQuality: ReplicaQuality | null;
}): { width: number; height: number } {
  if (!photo.width || !photo.height) return { width: 0, height: 0 };
  const swap = photo.orientation !== null && photo.orientation >= 5 && photo.orientation <= 8;
  let width = swap ? photo.height : photo.width;
  let height = swap ? photo.width : photo.height;
  const size = effectivePublicSize(photo.publicSize ?? 'long2048', photo.replicaQuality);
  const longEdge = Math.max(width, height);
  if (size === 'long2048' && longEdge > PUBLIC_DISPLAY_LONG_EDGE) {
    const scale = PUBLIC_DISPLAY_LONG_EDGE / longEdge;
    width = Math.max(1, Math.round(width * scale));
    height = Math.max(1, Math.round(height * scale));
  }
  return { width, height };
}

export async function listPublicPhotos(
  db: Db,
  query: PublicPhotosQuery,
): Promise<PublicPhotosResponse> {
  const limit = query.limit ?? PUBLIC_PHOTOS_DEFAULT_LIMIT;
  const where = publicPhotoFilter(query);

  const [totals, rows] = await Promise.all([
    db
      .select({
        total: sql<number>`count(*)`,
        photographers: sql<number>`count(distinct ${cloudPhotos.ownerId})`,
      })
      .from(cloudPhotos)
      .where(where)
      .get(),
    db
      .select({
        id: cloudPhotos.id,
        ownerId: cloudPhotos.ownerId,
        photographerName: user.name,
        width: cloudPhotos.width,
        height: cloudPhotos.height,
        orientation: cloudPhotos.orientation,
        publicSize: cloudPhotos.publicSize,
        replicaQuality: cloudPhotos.replicaQuality,
        // Source columns: what the DTO is derived from. The `pub_*` columns are only used above
        // to find the candidates, never copied into the DTO.
        deletedAt: cloudPhotos.deletedAt,
        storageState: cloudPhotos.storageState,
        replicaState: cloudPhotos.replicaState,
        lat: cloudPhotos.lat,
        lng: cloudPhotos.lng,
        correctedLat: cloudPhotos.correctedLat,
        correctedLng: cloudPhotos.correctedLng,
        headingDeg: cloudPhotos.headingDeg,
        correctedHeadingDeg: cloudPhotos.correctedHeadingDeg,
        takenAt: cloudPhotos.takenAt,
        takenOffsetMin: cloudPhotos.takenOffsetMin,
        make: cloudPhotos.make,
        model: cloudPhotos.model,
        focalLengthMm: cloudPhotos.focalLengthMm,
        publicLocation: cloudPhotos.publicLocation,
        publicHeading: cloudPhotos.publicHeading,
        publicTime: cloudPhotos.publicTime,
        publicDevice: cloudPhotos.publicDevice,
      })
      .from(cloudPhotos)
      .innerJoin(user, eq(user.id, cloudPhotos.ownerId))
      .where(where)
      // Newest first; photos without a date come last.
      .orderBy(desc(cloudPhotos.pubTakenDate), asc(cloudPhotos.id))
      .limit(limit)
      .all(),
  ]);

  const zones = await loadZonesByOwner(
    db,
    rows.map((r) => r.ownerId),
  );
  const photos: PublicPhotoDto[] = [];
  let dropped = 0;
  const since = query.since !== undefined ? utcDay(query.since) : undefined;
  for (const row of rows) {
    // The DTO comes from the exact stored columns and the owner's zones as they are now, so a
    // stale `pub_*` column can never reach the response. The filters are applied to the fresh
    // values as well: the SQL only used the `pub_*` columns to find candidates.
    const fields = publicFieldsOf(row, zones.get(row.ownerId) ?? []);
    if (
      !fields.visible ||
      fields.lat === null ||
      fields.lng === null ||
      !boxContains(query.bbox, fields.lat, fields.lng) ||
      (since !== undefined && (fields.takenDate === null || fields.takenDate < since)) ||
      (query.headingOnly && fields.headingDeg === null)
    ) {
      dropped += 1;
      continue;
    }
    const hasDevice =
      fields.make !== null || fields.model !== null || fields.focalLengthMm !== null;
    photos.push({
      id: row.id,
      lat: fields.lat,
      lng: fields.lng,
      approx: fields.approx,
      headingDeg: fields.headingDeg,
      takenAt: fields.takenAt,
      takenOffsetMin: fields.takenOffsetMin,
      takenDate: fields.takenDate,
      photographer: { id: row.ownerId, name: row.photographerName },
      ...(hasDevice && {
        device: { make: fields.make, model: fields.model, focalLengthMm: fields.focalLengthMm },
      }),
      ...displaySize(row),
    });
  }

  // Rows the second check dropped are not counted either. (Only the returned page is checked, so
  // a stale row beyond `limit` can still be counted until the next write fixes its `pub_*`.)
  const total = Math.max(0, (totals?.total ?? 0) - dropped);
  return {
    photos,
    total,
    photographers: Math.min(totals?.photographers ?? 0, total),
    truncated: photos.length < total,
  };
}
