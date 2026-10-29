import {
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
import { isPubliclyVisible, loadZonesByOwner } from './visibility';

// `GET /public/photos`: the photos on the public map inside a box. Nothing here reads the exact
// position columns for output: a DTO is built from the `pub_*` columns only. The exact columns
// are read for one purpose, the second visibility check (see ./visibility.ts).

/** `YYYY-MM-DD` of the UTC day of an instant, the form of `pub_taken_date`. */
export function utcDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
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
        // Public columns: what may leave the server.
        pubLat: cloudPhotos.pubLat,
        pubLng: cloudPhotos.pubLng,
        pubApprox: cloudPhotos.pubApprox,
        pubHeadingDeg: cloudPhotos.pubHeadingDeg,
        pubTakenAt: cloudPhotos.pubTakenAt,
        pubTakenOffsetMin: cloudPhotos.pubTakenOffsetMin,
        pubTakenDate: cloudPhotos.pubTakenDate,
        pubMake: cloudPhotos.pubMake,
        pubModel: cloudPhotos.pubModel,
        pubFocalLengthMm: cloudPhotos.pubFocalLengthMm,
        width: cloudPhotos.width,
        height: cloudPhotos.height,
        orientation: cloudPhotos.orientation,
        publicSize: cloudPhotos.publicSize,
        replicaQuality: cloudPhotos.replicaQuality,
        // Source columns: read only to check visibility again, never copied into the DTO.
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
  for (const row of rows) {
    // A column that is null while `pub_visible` is set means a broken row: not public.
    if (
      row.pubLat === null ||
      row.pubLng === null ||
      !isPubliclyVisible(row, zones.get(row.ownerId) ?? [])
    ) {
      dropped += 1;
      continue;
    }
    const hasDevice =
      row.pubMake !== null || row.pubModel !== null || row.pubFocalLengthMm !== null;
    photos.push({
      id: row.id,
      lat: row.pubLat,
      lng: row.pubLng,
      approx: row.pubApprox,
      headingDeg: row.pubHeadingDeg,
      takenAt: row.pubTakenAt,
      takenOffsetMin: row.pubTakenOffsetMin,
      takenDate: row.pubTakenDate,
      photographer: { id: row.ownerId, name: row.photographerName },
      ...(hasDevice && {
        device: { make: row.pubMake, model: row.pubModel, focalLengthMm: row.pubFocalLengthMm },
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
