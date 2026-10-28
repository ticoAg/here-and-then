import { and, count, isNull, eq, sql } from 'drizzle-orm';
import type { BaseSQLiteDatabase } from 'drizzle-orm/sqlite-core';
import { photoRecords } from './schema';

/** Counts over available, non-deleted photo records, using the original (scanned) metadata. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function libraryStatsQuery<M extends 'sync' | 'async'>(db: BaseSQLiteDatabase<M, any, any>) {
  const c = photoRecords;
  return db
    .select({
      total: count(),
      withGps: sql<number>`coalesce(sum(${c.lat} IS NOT NULL AND ${c.lng} IS NOT NULL), 0)`,
      withHeading: sql<number>`coalesce(sum(${c.headingDeg} IS NOT NULL), 0)`,
      withoutGps: sql<number>`coalesce(sum(${c.lat} IS NULL OR ${c.lng} IS NULL), 0)`,
    })
    .from(c)
    .where(and(isNull(c.deletedAt), eq(c.sourceStatus, 'available')));
}
