import { and, eq, lt, sql } from 'drizzle-orm';
import type { BaseSQLiteDatabase, SQLiteColumn } from 'drizzle-orm/sqlite-core';
import { photoRecords, type SourceKind } from './schema';

// The drivers differ only in result type and schema, so the helpers accept any of them.
type Mode = 'sync' | 'async';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnySqliteDb<M extends Mode> = BaseSQLiteDatabase<M, any, any>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SyncSqliteDb = BaseSQLiteDatabase<'sync', any, any>;

/** A scanned photo as delivered by the media-index module (structurally the same type). */
export type IngestPhoto = {
  sourceKind: SourceKind;
  sourceId: string;
  lat: number | null;
  lng: number | null;
  headingDeg: number | null;
  takenAt: number | null;
  takenOffsetMin: number | null;
  make: string | null;
  model: string | null;
  focalLengthMm: number | null;
  width: number | null;
  height: number | null;
  orientation: number | null;
};

/**
 * Rows per INSERT. Each row binds 17 values and older SQLite builds allow 999 variables per
 * statement, so 50 rows (850 variables) is safe everywhere.
 */
export const INGEST_CHUNK_SIZE = 50;

const excluded = (c: SQLiteColumn) => sql.raw(`excluded."${c.name}"`);

/**
 * Insert-or-update by source reference. On conflict only the scanned metadata, the source link
 * and the status are refreshed; id, user corrections, storage state and event link are kept.
 * A photo that was soft-deleted and shows up again is revived.
 */
export function upsertPhotosQuery<M extends Mode>(
  db: AnySqliteDb<M>,
  args: { dataSourceId: string; photos: readonly IngestPhoto[]; now: number; newId: () => string },
) {
  const c = photoRecords;
  return db
    .insert(c)
    .values(
      args.photos.map((p) => ({
        id: args.newId(),
        dataSourceId: args.dataSourceId,
        sourceKind: p.sourceKind,
        sourceId: p.sourceId,
        sourceStatus: 'available' as const,
        lat: p.lat,
        lng: p.lng,
        headingDeg: p.headingDeg,
        takenAt: p.takenAt,
        takenOffsetMin: p.takenOffsetMin,
        make: p.make,
        model: p.model,
        focalLengthMm: p.focalLengthMm,
        width: p.width,
        height: p.height,
        orientation: p.orientation,
        updatedAt: args.now,
      })),
    )
    .onConflictDoUpdate({
      target: [c.sourceKind, c.sourceId],
      set: {
        dataSourceId: excluded(c.dataSourceId),
        sourceStatus: 'available',
        lat: excluded(c.lat),
        lng: excluded(c.lng),
        headingDeg: excluded(c.headingDeg),
        takenAt: excluded(c.takenAt),
        takenOffsetMin: excluded(c.takenOffsetMin),
        make: excluded(c.make),
        model: excluded(c.model),
        focalLengthMm: excluded(c.focalLengthMm),
        width: excluded(c.width),
        height: excluded(c.height),
        orientation: excluded(c.orientation),
        updatedAt: excluded(c.updatedAt),
        deletedAt: null,
      },
    });
}

/** Writes photos in chunks. Call inside a transaction. Returns the number of rows written. */
export function ingestPhotos(
  db: SyncSqliteDb,
  args: { dataSourceId: string; photos: readonly IngestPhoto[]; now: number; newId: () => string },
): number {
  for (let i = 0; i < args.photos.length; i += INGEST_CHUNK_SIZE) {
    upsertPhotosQuery(db, { ...args, photos: args.photos.slice(i, i + INGEST_CHUNK_SIZE) }).run();
  }
  return args.photos.length;
}

/**
 * After a FULL scan that started at `scanStartedAt`: every available record of the source that
 * the scan did not rewrite (updated_at older than the scan start) is no longer in the library.
 * Incremental scans must not call this: they only return changed items.
 */
export function markUnseenMissingQuery<M extends Mode>(
  db: AnySqliteDb<M>,
  args: { dataSourceId: string; scanStartedAt: number; now: number },
) {
  const c = photoRecords;
  return db
    .update(c)
    .set({ sourceStatus: 'missing', updatedAt: args.now })
    .where(
      and(
        eq(c.dataSourceId, args.dataSourceId),
        eq(c.sourceStatus, 'available'),
        lt(c.updatedAt, args.scanStartedAt),
      ),
    );
}
