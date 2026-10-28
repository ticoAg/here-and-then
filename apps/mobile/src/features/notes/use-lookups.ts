import { notePoiQuery, trips, type Trip } from '@hereandthen/db';
import { and, eq, isNull } from 'drizzle-orm';
import { useLiveQuery } from 'drizzle-orm/expo-sqlite';

import { db } from '@/db';

/** A trip by id, live; null for no id or an unknown trip. */
export function useTripById(id: string | null): Trip | null {
  const { data } = useLiveQuery(
    db
      .select()
      .from(trips)
      .where(and(eq(trips.id, id ?? ''), isNull(trips.deletedAt))),
    [id],
  );
  return id ? (data[0] ?? null) : null;
}

/** A place by id (`pois.id`), live: names, subtitle and position. Null for no id or an unknown one. */
export function usePoiById(id: string | null) {
  const { data } = useLiveQuery(notePoiQuery(db, id ?? ''), [id]);
  return id ? (data[0] ?? null) : null;
}
