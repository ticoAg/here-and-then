import { photoRecords, sources } from '@hereandthen/db';
import { desc, eq } from 'drizzle-orm';

import type { Db } from '@/db';
import type { MediaIndex } from '@/platform/media-index';

import { runScanSession } from './scan-session';
import { ensureAlbumSource } from './sources-repo';

/** Timings of one benchmark scan, for the S1 screen. */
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

/**
 * S1 benchmark entry: scans the device gallery only (folders are left out) through the same
 * session code as the app, and reports the timings.
 */
export async function runScan(args: {
  kind: 'full' | 'incremental';
  mediaIndex: MediaIndex;
  db: Db;
  newId: () => string;
  now?: () => number;
}): Promise<ScanReport> {
  const now = args.now ?? Date.now;
  ensureAlbumSource({
    kind: args.mediaIndex.libraryKind,
    newId: args.newId,
    now: now(),
    handle: args.db,
  });
  const outcome = await runScanSession(
    { db: args.db, mediaIndex: args.mediaIndex, newId: args.newId, now },
    {
      trigger: 'manual',
      onlyKinds: [args.mediaIndex.libraryKind],
      forceFull: args.kind === 'full',
    },
  );
  return {
    kind: outcome.kind,
    photos: outcome.photos,
    batches: outcome.batches,
    totalMs: outcome.totalMs,
    nativeMs: outcome.nativeMs,
    dbMs: outcome.dbMs,
  };
}

/** Deletes the index (records and sources). Originals are not touched. */
export function resetIndex(db: Db) {
  db.transaction((tx) => {
    tx.delete(photoRecords).run(); // photo_records reference sources, so they go first
    tx.delete(sources).run();
  });
}

/** Source ids of the most recently taken available photos, for the thumbnail probe. */
export function listRecentSourceIds(db: Db, limit: number) {
  return db
    .select({ sourceKind: photoRecords.sourceKind, sourceId: photoRecords.sourceId })
    .from(photoRecords)
    .where(eq(photoRecords.sourceStatus, 'available'))
    .orderBy(desc(photoRecords.takenAt))
    .limit(limit)
    .all();
}
