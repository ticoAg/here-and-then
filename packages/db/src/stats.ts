import { and, count, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { AnySqliteDb, Mode } from './db-types';
import { effectiveHeadingSql, hasLocationSql } from './effective';
import { photoRecords, type SourceStatus } from './schema';

/**
 * Counts over non-deleted photo records, by effective values (a user's correction wins over the
 * original). By default only records whose original is available are counted. Pass `statuses`
 * to include others, and `dataSourceId` to count one source.
 */
export function libraryStatsQuery<M extends Mode>(
  db: AnySqliteDb<M>,
  opts: { statuses?: readonly SourceStatus[]; dataSourceId?: string } = {},
) {
  const c = photoRecords;
  const statuses = opts.statuses ?? (['available'] as const);
  return db
    .select({
      total: count(),
      withGps: sql<number>`coalesce(sum(${hasLocationSql}), 0)`,
      withHeading: sql<number>`coalesce(sum(${effectiveHeadingSql} IS NOT NULL), 0)`,
      withoutGps: sql<number>`coalesce(sum(NOT (${hasLocationSql})), 0)`,
    })
    .from(c)
    .where(
      and(
        isNull(c.deletedAt),
        statuses.length > 0 ? inArray(c.sourceStatus, [...statuses]) : sql`0`,
        opts.dataSourceId ? eq(c.dataSourceId, opts.dataSourceId) : undefined,
      ),
    );
}
