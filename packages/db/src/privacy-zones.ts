import { and, asc, eq, gte, isNull, lte, or } from 'drizzle-orm';
import { isInPrivacyZone, privacyZoneBox, type PrivacyZone } from '@hereandthen/core';
import type { SyncSqliteDb } from './db-types';
import { effectiveLatSql, effectiveLngSql } from './effective';
import { photoRecords, privacyZones, type NewPrivacyZone, type PrivacyZoneKind } from './schema';

// Privacy zones (家, 公司): CRUD as queries the app runs in a transaction, and the photo counts
// the zone screens show. Deleting is a soft delete so the deletion syncs.

const z = privacyZones;
const c = photoRecords;

/** The zones in the order they were created (ids are UUIDv7). */
export function listPrivacyZonesQuery(db: SyncSqliteDb) {
  return db.select().from(z).where(isNull(z.deletedAt)).orderBy(asc(z.id));
}

export function privacyZoneByIdQuery(db: SyncSqliteDb, id: string) {
  return db
    .select()
    .from(z)
    .where(and(isNull(z.deletedAt), eq(z.id, id)));
}

export function insertPrivacyZoneQuery(db: SyncSqliteDb, zone: NewPrivacyZone) {
  return db.insert(z).values(zone);
}

export type PrivacyZonePatch = {
  name?: string;
  kind?: PrivacyZoneKind;
  lat?: number;
  lng?: number;
  radiusM?: number;
};

/** Changes a zone; keys left out are not touched. */
export function updatePrivacyZoneQuery(
  db: SyncSqliteDb,
  args: { id: string; patch: PrivacyZonePatch; now: number },
) {
  const { name, kind, lat, lng, radiusM } = args.patch;
  return db
    .update(z)
    .set({
      ...(name !== undefined && { name }),
      ...(kind !== undefined && { kind }),
      ...(lat !== undefined && { lat }),
      ...(lng !== undefined && { lng }),
      ...(radiusM !== undefined && { radiusM }),
      updatedAt: args.now,
    })
    .where(and(isNull(z.deletedAt), eq(z.id, args.id)));
}

/** Soft delete. The photos keep their state: removing a zone does not publish anything. */
export function deletePrivacyZoneQuery(db: SyncSqliteDb, args: { id: string; now: number }) {
  return db
    .update(z)
    .set({ deletedAt: args.now, updatedAt: args.now })
    .where(and(isNull(z.deletedAt), eq(z.id, args.id)));
}

/** A stored zone as the pure rules take it. */
export function toPrivacyZone(row: { lat: number; lng: number; radiusM: number }): PrivacyZone {
  return { lat: row.lat, lng: row.lng, radiusM: row.radiusM };
}

/**
 * Photos that may lie inside a zone: those whose effective position is in the zone's bounding
 * box. SQLite has no distance function to rely on, so the exact test is `photosInsideZone`.
 */
export function photosNearZoneQuery(db: SyncSqliteDb, zone: PrivacyZone) {
  const box = privacyZoneBox(zone);
  const lngInside =
    box.west <= box.east
      ? and(gte(effectiveLngSql, box.west), lte(effectiveLngSql, box.east))
      : or(gte(effectiveLngSql, box.west), lte(effectiveLngSql, box.east));
  return db
    .select({ id: c.id, lat: effectiveLatSql, lng: effectiveLngSql, storageState: c.storageState })
    .from(c)
    .where(
      and(
        isNull(c.deletedAt),
        gte(effectiveLatSql, box.south),
        lte(effectiveLatSql, box.north),
        lngInside,
      ),
    );
}

type Located = { lat: number | null; lng: number | null };

/** The exact test over the rows of `photosNearZoneQuery`. */
export function photosInsideZone<T extends Located>(rows: readonly T[], zone: PrivacyZone): T[] {
  return rows.filter(
    (r) => r.lat !== null && r.lng !== null && isInPrivacyZone({ lat: r.lat, lng: r.lng }, zone),
  );
}

/** "已保护 N 张": photos (not deleted, any storage state) inside the zone, by effective position. */
export function countPhotosInZone(db: SyncSqliteDb, zone: PrivacyZone): number {
  return photosInsideZone(photosNearZoneQuery(db, zone).all(), zone).length;
}
