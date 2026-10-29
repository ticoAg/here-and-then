import type { PrivacyZone, PublicPhotoDto } from '@hereandthen/core';
import { and, eq, isNull, or, sql, type SQL } from 'drizzle-orm';

import { cloudPhotos, user, type CloudPhotoRow, type Db } from '../db';
import { displaySize } from './photos';
import { loadZonesByOwner, publicFieldsOf, type VisibilityRow } from './visibility';

// The photo columns and the DTO builder the three #32 endpoints share: the photo detail, the
// photographer profile and the same-spot comparison (docs/tech-stack.md 7.4). Like the listing of
// the public map, everything sent is derived at serve time from the stored source columns and the
// owner's current privacy zones (`publicFieldsOf`); the `pub_*` columns only find candidates.

/** What a photo needs to be turned into a DTO. Never sent as it is. */
export const photoColumns = {
  id: cloudPhotos.id,
  ownerId: cloudPhotos.ownerId,
  photographerName: user.name,
  blobKey: cloudPhotos.blobKey,
  width: cloudPhotos.width,
  height: cloudPhotos.height,
  orientation: cloudPhotos.orientation,
  publicSize: cloudPhotos.publicSize,
  replicaQuality: cloudPhotos.replicaQuality,
  pubTakenDate: cloudPhotos.pubTakenDate,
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
} as const;

export type PhotoRow = VisibilityRow &
  Pick<
    CloudPhotoRow,
    | 'id'
    | 'blobKey'
    | 'width'
    | 'height'
    | 'orientation'
    | 'publicSize'
    | 'replicaQuality'
    | 'pubTakenDate'
  > & { photographerName: string };

/** A photo row that is on the public map right now, and its DTO. */
export type PublicPhoto = { row: PhotoRow; dto: PublicPhotoDto };

/**
 * The DTO of a stored photo for the owner's zones as they are now; null when the photo is not
 * public (or has no replica to show). The row never leaves the server, only the DTO.
 */
export function toPublicPhoto(row: PhotoRow, zones: readonly PrivacyZone[]): PublicPhoto | null {
  if (!row.blobKey) return null;
  const fields = publicFieldsOf(row, zones);
  if (!fields.visible || fields.lat === null || fields.lng === null) return null;
  const hasDevice = fields.make !== null || fields.model !== null || fields.focalLengthMm !== null;
  return {
    row,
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
  };
}

/** The public photos among prefiltered rows, in the order of the rows. */
export async function toPublicPhotos(db: Db, rows: readonly PhotoRow[]): Promise<PublicPhoto[]> {
  const zones = await loadZonesByOwner(
    db,
    rows.map((r) => r.ownerId),
  );
  const out: PublicPhoto[] = [];
  for (const row of rows) {
    const photo = toPublicPhoto(row, zones.get(row.ownerId) ?? []);
    if (photo) out.push(photo);
  }
  return out;
}

/** The photo with this id if it is public now; null for "no such photo", "not public", "in a zone". */
export async function loadPublicPhoto(db: Db, id: string): Promise<PublicPhoto | null> {
  if (id === '' || id.length > 128) return null;
  const row = await db
    .select(photoColumns)
    .from(cloudPhotos)
    .innerJoin(user, eq(user.id, cloudPhotos.ownerId))
    .where(and(eq(cloudPhotos.id, id), eq(cloudPhotos.pubVisible, true)))
    .get();
  if (!row) return null;
  const zones = (await loadZonesByOwner(db, [row.ownerId])).get(row.ownerId) ?? [];
  return toPublicPhoto(row, zones);
}

// ---- order and paging ----------------------------------------------------------------------------

// Lists of photos are newest first by the shared local day, then by id; photos without a date
// come last (SQLite sorts NULL lowest, so `DESC` puts it there). The cursor is `t:id` with `t`
// the day number since 1970 (`NO_DATE_T` for no date), which fits `encodePageCursor`.

const DAY_MS = 86_400_000;
/** Below every day number of the years 0000 to 9999. */
export const NO_DATE_T = -1_000_000_000;

export type OrderKey = { date: string | null; id: string };

export function cursorT(date: string | null): number {
  if (date === null) return NO_DATE_T;
  const ms = Date.parse(`${date}T00:00:00Z`);
  return Number.isFinite(ms) ? Math.floor(ms / DAY_MS) : NO_DATE_T;
}

function dateOfT(t: number): string | null {
  if (t === NO_DATE_T) return null;
  const d = new Date(t * DAY_MS);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

/** Newest day first, then id ascending; no date last. */
export function compareNewest(a: OrderKey, b: OrderKey): number {
  if (a.date !== b.date) {
    if (a.date === null) return 1;
    if (b.date === null) return -1;
    return a.date < b.date ? 1 : -1;
  }
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** Whether `key` comes after the cursor in the newest-first order. */
export function isAfterCursor(key: OrderKey, cursor: { t: number; id: string }): boolean {
  return compareNewest({ date: dateOfT(cursor.t), id: cursor.id }, key) < 0;
}

/** The SQL form of `isAfterCursor` over the `pub_taken_date` prefilter column. */
export function afterCursorSql(cursor: { t: number; id: string }): SQL {
  const date = dateOfT(cursor.t);
  if (date === null) {
    return and(isNull(cloudPhotos.pubTakenDate), sql`${cloudPhotos.id} > ${cursor.id}`)!;
  }
  return or(
    sql`${cloudPhotos.pubTakenDate} < ${date}`,
    and(eq(cloudPhotos.pubTakenDate, date), sql`${cloudPhotos.id} > ${cursor.id}`),
    isNull(cloudPhotos.pubTakenDate),
  )!;
}
