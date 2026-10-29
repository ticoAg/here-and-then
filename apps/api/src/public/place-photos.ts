import {
  isOnSitePhoto,
  isPositionCorrected,
  ON_SITE_RADIUS_M,
  privacyZoneBox,
  type FilterablePhoto,
  type GeoBox,
  type LatLng,
  type PublicFields,
  type PublicPhotoDto,
} from '@hereandthen/core';
import { and, asc, desc, eq, gte, isNotNull, lte } from 'drizzle-orm';

import { cloudPhotos, user, type Db } from '../db';
import { displaySize } from './photos';
import { loadZonesByOwner, publicFieldsOf } from './visibility';

// The on-site photos of a place (docs/tech-stack.md 7.4, decision 7), found the way every public
// route finds photos: the `pub_*` columns narrow the candidates in SQL, then each candidate is
// derived again from the stored columns and its owner's current privacy zones
// (`publicFieldsOf`), and only then judged by `isOnSitePhoto`. A stale `pub_*` column can make a
// photo a candidate but never an on-site photo that is shown.

/** Margin around the on-site radius for the SQL box; the exact distance test is `isOnSitePhoto`. */
const BOX_RADIUS_M = ON_SITE_RADIUS_M + 25;

/**
 * Most candidates read for one place, newest first. A place with more on-site photos than this
 * counts only the newest ones (the counts and the compass are of those too).
 */
export const ON_SITE_CANDIDATES_MAX = 3000;

/** The box around a place that holds every position within `ON_SITE_RADIUS_M` of it. */
export function onSiteBox(place: LatLng): GeoBox {
  return privacyZoneBox({ ...place, radiusM: BOX_RADIUS_M });
}

/** One on-site photo of a place, ready to filter, order and send. */
export type OnSitePhoto = {
  dto: PublicPhotoDto;
  /** What `matchesPlaceFilter` reads (the public time, like the DTO). */
  filterable: FilterablePhoto;
  /** The order key, see `sortKeyOf`. */
  sortKey: number;
};

/**
 * Newest first by what the public can see of the time: the photo's local wall-clock time as UTC
 * ms when it was published to the minute, else the start of its local day. Photos of one day with
 * date precision therefore never reveal which was taken first; ties break by id.
 */
export function sortKeyOf(
  fields: Pick<PublicFields, 'takenAt' | 'takenOffsetMin' | 'takenDate'>,
): number {
  if (fields.takenAt !== null) return fields.takenAt + (fields.takenOffsetMin ?? 0) * 60_000;
  if (fields.takenDate !== null) {
    const day = Date.parse(`${fields.takenDate}T00:00:00Z`);
    if (Number.isFinite(day)) return day;
  }
  return 0;
}

/** Newest first, then by id: the order of the page and the meaning of its cursor. */
export function compareOnSite(a: OnSitePhoto, b: OnSitePhoto): number {
  return b.sortKey - a.sortKey || (a.dto.id < b.dto.id ? -1 : a.dto.id > b.dto.id ? 1 : 0);
}

/** The photos that come after a cursor (`t`, `id`) in `compareOnSite` order; all when null. */
export function afterCursor(
  photos: readonly OnSitePhoto[],
  cursor: { t: number; id: string } | null,
): OnSitePhoto[] {
  if (!cursor) return [...photos];
  return photos.filter(
    (p) => p.sortKey < cursor.t || (p.sortKey === cursor.t && p.dto.id > cursor.id),
  );
}

/**
 * Every on-site photo of a place, newest first (capped at `ON_SITE_CANDIDATES_MAX` candidates).
 * A photo is on site when it is public right now, its position is exact (not the 500 m cell), it
 * is the original GPS (not a correction), its capture time is known, and it was taken within
 * `ON_SITE_RADIUS_M` of the place.
 */
export async function loadOnSitePhotos(db: Db, place: LatLng): Promise<OnSitePhoto[]> {
  const box = onSiteBox(place);
  const rows = await db
    .select({
      id: cloudPhotos.id,
      ownerId: cloudPhotos.ownerId,
      photographerName: user.name,
      width: cloudPhotos.width,
      height: cloudPhotos.height,
      orientation: cloudPhotos.orientation,
      publicSize: cloudPhotos.publicSize,
      replicaQuality: cloudPhotos.replicaQuality,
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
    .where(
      and(
        eq(cloudPhotos.pubVisible, true),
        eq(cloudPhotos.pubApprox, false),
        isNotNull(cloudPhotos.pubTakenDate),
        gte(cloudPhotos.pubLat, box.south),
        lte(cloudPhotos.pubLat, box.north),
        gte(cloudPhotos.pubLng, box.west),
        lte(cloudPhotos.pubLng, box.east),
      ),
    )
    .orderBy(desc(cloudPhotos.pubTakenDate), asc(cloudPhotos.id))
    .limit(ON_SITE_CANDIDATES_MAX)
    .all();

  const zones = await loadZonesByOwner(
    db,
    rows.map((r) => r.ownerId),
  );
  const photos: OnSitePhoto[] = [];
  for (const row of rows) {
    const fields = publicFieldsOf(row, zones.get(row.ownerId) ?? []);
    if (!fields.visible || fields.lat === null || fields.lng === null) continue;
    const onSite = isOnSitePhoto(
      {
        lat: fields.lat,
        lng: fields.lng,
        approx: fields.approx,
        positionCorrected: isPositionCorrected(row),
        // The stored capture time: "known" is about the original, not about what is published.
        takenAt: row.takenAt,
      },
      place,
    );
    if (!onSite || row.takenAt === null) continue;
    const hasDevice =
      fields.make !== null || fields.model !== null || fields.focalLengthMm !== null;
    photos.push({
      dto: {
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
      },
      filterable: {
        lat: fields.lat,
        lng: fields.lng,
        // The public time only: a date-only photo is filtered by its day, never by its minute.
        takenAt: fields.takenAt,
        takenOffsetMin: fields.takenOffsetMin,
        takenDate: fields.takenDate,
      },
      sortKey: sortKeyOf(fields),
    });
  }
  return photos.sort(compareOnSite);
}
