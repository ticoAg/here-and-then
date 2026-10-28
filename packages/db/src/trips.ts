import { and, eq, isNull } from 'drizzle-orm';
import type { SyncSqliteDb } from './db-types';
import { trips } from './schema';

/**
 * The trip in travel mode: the one non-deleted trip with status `active`, or none. There is at
 * most one (unique index `trips_one_active`), so the result has zero or one row.
 */
export function activeTripQuery(db: SyncSqliteDb) {
  return db
    .select()
    .from(trips)
    .where(and(eq(trips.status, 'active'), isNull(trips.deletedAt)))
    .limit(1);
}
