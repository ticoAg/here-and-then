import { and, desc, eq, isNull } from 'drizzle-orm';
import type { SyncSqliteDb } from './db-types';
import { effectiveHeadingSql, effectiveLatSql, effectiveLngSql } from './effective';
import { photoRecords, type StorageState } from './schema';

// Read queries of the photo permission screens (12 照片权限, 13 批量设置). Writes go through
// `changeStorage` / `applyStorageChange` in storage.ts, never through these.

const c = photoRecords;

/**
 * Every photo that is not deleted, newest first, with what the batch screen draws and groups by:
 * the thumbnail reference, time, effective position and heading, place name, and the storage and
 * Cloud copy state. Same row shape as the gallery's list plus `storageState` and `replicaState`.
 */
export function batchPhotosQuery(db: SyncSqliteDb) {
  return db
    .select({
      id: c.id,
      sourceKind: c.sourceKind,
      sourceId: c.sourceId,
      sourceStatus: c.sourceStatus,
      takenAt: c.takenAt,
      takenOffsetMin: c.takenOffsetMin,
      lat: effectiveLatSql,
      lng: effectiveLngSql,
      headingDeg: effectiveHeadingSql,
      placeName: c.correctedPlaceName,
      storageState: c.storageState,
      replicaState: c.replicaState,
    })
    .from(c)
    .where(isNull(c.deletedAt))
    .orderBy(desc(c.takenAt), desc(c.id));
}

/** Ids of the photos in one storage state ("全部公开照片改为私人" takes the public ones). */
export function photoIdsByStorageQuery(db: SyncSqliteDb, state: StorageState) {
  return db
    .select({ id: c.id })
    .from(c)
    .where(and(isNull(c.deletedAt), eq(c.storageState, state)));
}
