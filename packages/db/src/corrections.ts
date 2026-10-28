import { and, between, inArray, isNull, sql } from 'drizzle-orm';
import { chunked, SQL_IN_CHUNK, type SyncSqliteDb } from './db-types';
import { effectiveHeadingSql, effectiveLatSql, effectiveLngSql, hasLocationSql } from './effective';
import { photoRecords } from './schema';

// User corrections (screen 08). They are written only to the `corrected*` columns and
// `headingReviewed`; the columns read from the original (lat, lng, headingDeg, ...) and the
// original file are never touched. Reading prefers a correction over the original, see
// effective.ts. A rescan does not write the `corrected*` columns either (ingest.ts), so a
// correction survives it.
//
// Open question "correction vs. an original that later gains GPS": the correction wins. The
// original's own coordinates stay in `lat`/`lng`, so the detail screen can say that the original
// has GPS now and offer to drop the correction (`clearCorrection`).

const c = photoRecords;

/** Normalizes a heading to [0, 360). */
const normalizeDeg = (deg: number) => ((deg % 360) + 360) % 360;

/**
 * What to change. A key left out (undefined) is not touched; `null` clears that part.
 * - `location`: sets both corrected coordinates, or clears both.
 * - `headingDeg`: sets the corrected heading (any angle, stored in [0, 360)), or clears it.
 * - `headingReviewed`: the user went through the heading and confirmed it. Setting a heading
 *   does not set this on its own, so "keep unknown" is `{ headingDeg: null, headingReviewed: true }`.
 * - `placeName`: trimmed; an empty text clears it.
 */
export type CorrectionPatch = {
  location?: { lat: number; lng: number } | null;
  headingDeg?: number | null;
  headingReviewed?: boolean;
  placeName?: string | null;
};

export type ApplyCorrectionArgs = {
  /** `photo_records.id`s. Any number: they are processed in chunks. Deleted records are skipped. */
  ids: readonly string[];
  patch: CorrectionPatch;
  now: number;
};

function patchToSet(patch: CorrectionPatch, now: number) {
  const set: Partial<typeof c.$inferInsert> = {};
  if (patch.location !== undefined) {
    if (patch.location === null) {
      set.correctedLat = null;
      set.correctedLng = null;
    } else {
      const { lat, lng } = patch.location;
      if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
        throw new RangeError(`latitude out of range: ${lat}`);
      }
      if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
        throw new RangeError(`longitude out of range: ${lng}`);
      }
      set.correctedLat = lat;
      set.correctedLng = lng;
    }
  }
  if (patch.headingDeg !== undefined) {
    if (patch.headingDeg === null) {
      set.correctedHeadingDeg = null;
    } else {
      if (!Number.isFinite(patch.headingDeg)) {
        throw new RangeError(`heading is not a number: ${patch.headingDeg}`);
      }
      set.correctedHeadingDeg = normalizeDeg(patch.headingDeg);
    }
  }
  if (patch.headingReviewed !== undefined) set.headingReviewed = patch.headingReviewed;
  if (patch.placeName !== undefined) set.correctedPlaceName = patch.placeName?.trim() || null;
  // Nothing to change: leave updatedAt alone too.
  return Object.keys(set).length === 0 ? null : { ...set, updatedAt: now };
}

/**
 * The update for one chunk of at most `SQL_IN_CHUNK` ids; null when the patch is empty.
 * Throws `RangeError` for coordinates outside WGS-84 or a heading that is not a number.
 */
export function applyCorrectionQuery(
  db: SyncSqliteDb,
  args: ApplyCorrectionArgs & { ids: readonly string[] },
) {
  const set = patchToSet(args.patch, args.now);
  if (!set || args.ids.length === 0) return null;
  return db
    .update(c)
    .set(set)
    .where(and(isNull(c.deletedAt), inArray(c.id, [...args.ids])));
}

/** Applies the same correction to every id. Call inside a transaction. */
export function applyCorrection(db: SyncSqliteDb, args: ApplyCorrectionArgs): void {
  // Validate before the first write, so an invalid patch changes nothing.
  patchToSet(args.patch, args.now);
  for (const ids of chunked(args.ids, SQL_IN_CHUNK)) {
    applyCorrectionQuery(db, { ...args, ids })?.run();
  }
}

/** Removes every correction of the photos: position, heading, place name and the reviewed flag. */
export function clearCorrection(
  db: SyncSqliteDb,
  args: { ids: readonly string[]; now: number },
): void {
  applyCorrection(db, {
    ...args,
    patch: { location: null, headingDeg: null, headingReviewed: false, placeName: null },
  });
}

/** The columns the fix screen needs: identity, time, original and corrected values. */
function fixColumns() {
  return {
    id: c.id,
    sourceKind: c.sourceKind,
    sourceId: c.sourceId,
    sourceStatus: c.sourceStatus,
    takenAt: c.takenAt,
    takenOffsetMin: c.takenOffsetMin,
    make: c.make,
    model: c.model,
    /** As read from the original. */
    lat: c.lat,
    lng: c.lng,
    headingDeg: c.headingDeg,
    correctedLat: c.correctedLat,
    correctedLng: c.correctedLng,
    correctedHeadingDeg: c.correctedHeadingDeg,
    correctedPlaceName: c.correctedPlaceName,
    headingReviewed: c.headingReviewed,
    effectiveLat: effectiveLatSql,
    effectiveLng: effectiveLngSql,
    effectiveHeadingDeg: effectiveHeadingSql,
  };
}

/** Photos by id for the fix screen. At most `SQL_IN_CHUNK` ids; use `loadPhotosForFix` for more. */
export function photosForFixQuery(db: SyncSqliteDb, ids: readonly string[]) {
  return db
    .select(fixColumns())
    .from(c)
    .where(and(isNull(c.deletedAt), inArray(c.id, [...ids])));
}

export type FixPhoto = ReturnType<ReturnType<typeof photosForFixQuery>['all']>[number];

/** Runs `photosForFixQuery` in chunks. Order follows `ids`; unknown or deleted ids are left out. */
export function loadPhotosForFix(db: SyncSqliteDb, ids: readonly string[]): FixPhoto[] {
  const found = new Map<string, FixPhoto>();
  for (const chunk of chunked(ids, SQL_IN_CHUNK)) {
    for (const row of photosForFixQuery(db, chunk).all()) found.set(row.id, row);
  }
  return ids.flatMap((id) => {
    const row = found.get(id);
    return row ? [row] : [];
  });
}

/**
 * Photos taken in a UTC range (`from` to `to`, both included) with their effective position,
 * for suggestions and the "same group" count. Pair it with `sameDayWindow` of `@hereandthen/core`.
 * Photos without a capture time are not returned.
 */
export function photosTakenBetweenQuery(db: SyncSqliteDb, range: { from: number; to: number }) {
  return db
    .select({
      id: c.id,
      takenAt: c.takenAt,
      takenOffsetMin: c.takenOffsetMin,
      make: c.make,
      model: c.model,
      /** Effective position. */
      lat: effectiveLatSql,
      lng: effectiveLngSql,
      placeName: c.correctedPlaceName,
    })
    .from(c)
    .where(and(isNull(c.deletedAt), between(c.takenAt, range.from, range.to)));
}

/**
 * The photo with a position whose capture time is closest to `takenAt` (any day): zero or one
 * row with the effective `lat` and `lng`. The fix screen centers its map there when nothing
 * better is known. Photos without a capture time are not considered.
 */
export function nearestLocatedPhotoQuery(db: SyncSqliteDb, takenAt: number) {
  return db
    .select({ id: c.id, lat: effectiveLatSql, lng: effectiveLngSql })
    .from(c)
    .where(and(isNull(c.deletedAt), sql`${c.takenAt} IS NOT NULL`, hasLocationSql))
    .orderBy(sql`abs(${c.takenAt} - ${takenAt})`, c.id)
    .limit(1);
}
