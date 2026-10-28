import {
  ingestPhotos,
  libraryStatsQuery,
  markUnseenMissingQuery,
  photoRecords,
  sources,
} from '@hereandthen/db';
import { desc, eq } from 'drizzle-orm';

import type { Db } from '@/db';
import type { MediaIndex } from '@/platform/media-index';

export type ScanReport = {
  /** What actually ran: an incremental request without a saved cursor becomes a full scan. */
  kind: 'full' | 'incremental';
  photos: number;
  batches: number;
  totalMs: number;
  nativeMs: number;
  /** Time spent writing batches to SQLite, summed over all batches. */
  dbMs: number;
};

export type LibraryStats = {
  total: number;
  withGps: number;
  withHeading: number;
  withoutGps: number;
};

const DEVICE_SOURCE_NAME = 'Device gallery';

function getOrCreateDeviceSource(db: Db, newId: () => string, now: number) {
  const existing = db.select().from(sources).where(eq(sources.kind, 'mediastore')).get();
  if (existing) return existing;
  const row = {
    id: newId(),
    kind: 'mediastore' as const,
    name: DEVICE_SOURCE_NAME,
    updatedAt: now,
  };
  db.insert(sources).values(row).run();
  return { ...row, scanCursor: null, lastScannedAt: null, ownerId: null, deletedAt: null };
}

/**
 * Runs a scan and writes the results. This is the only code that writes scanned photos to the
 * database: one transaction per batch, and the cursor is saved only after the scan succeeded.
 */
export async function runScan(args: {
  kind: 'full' | 'incremental';
  mediaIndex: MediaIndex;
  db: Db;
  newId: () => string;
  now?: () => number;
}): Promise<ScanReport> {
  const { mediaIndex, db, newId } = args;
  const now = args.now ?? Date.now;
  const startedAt = now();
  const source = getOrCreateDeviceSource(db, newId, startedAt);
  const cursor = args.kind === 'incremental' ? source.scanCursor : null;
  const kind = cursor ? 'incremental' : 'full';

  let batches = 0;
  let dbMs = 0;
  const summary = await mediaIndex.scan({
    cursor,
    onBatch: (photos) => {
      const t0 = now();
      db.transaction((tx) => {
        ingestPhotos(tx, { dataSourceId: source.id, photos, now: t0, newId });
      });
      dbMs += now() - t0;
      batches++;
    },
  });

  const finishedAt = now();
  db.transaction((tx) => {
    if (kind === 'full') {
      markUnseenMissingQuery(tx, {
        dataSourceId: source.id,
        scanStartedAt: startedAt,
        now: finishedAt,
      }).run();
    }
    tx.update(sources)
      .set({ scanCursor: summary.nextCursor, lastScannedAt: finishedAt, updatedAt: finishedAt })
      .where(eq(sources.id, source.id))
      .run();
  });

  return {
    kind,
    photos: summary.count,
    batches,
    totalMs: now() - startedAt,
    nativeMs: summary.nativeElapsedMs,
    dbMs,
  };
}

export function getLibraryStats(db: Db): LibraryStats {
  const row = libraryStatsQuery(db).get();
  return {
    total: row?.total ?? 0,
    withGps: Number(row?.withGps ?? 0),
    withHeading: Number(row?.withHeading ?? 0),
    withoutGps: Number(row?.withoutGps ?? 0),
  };
}

export function resetIndex(db: Db) {
  db.transaction((tx) => {
    tx.delete(photoRecords).run(); // photo_records reference sources, so they go first
    tx.delete(sources).run();
  });
}

/** Source ids of the most recently taken available photos, for the thumbnail probe. */
export function listRecentSourceIds(db: Db, limit: number): string[] {
  return db
    .select({ sourceId: photoRecords.sourceId })
    .from(photoRecords)
    .where(eq(photoRecords.sourceStatus, 'available'))
    .orderBy(desc(photoRecords.takenAt))
    .limit(limit)
    .all()
    .map((r) => r.sourceId);
}
