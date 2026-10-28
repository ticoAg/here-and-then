import { activeTripQuery, type Trip } from '@hereandthen/db';
import { useLiveQuery } from 'drizzle-orm/expo-sqlite';

import { db } from '@/db';

/**
 * The trip in travel mode, or null when there is none (or while it is still loading). Live: it
 * updates when a trip is started, ended or edited. The map, trips and note screens use it to show
 * the travel-mode bar and to default a new record's trip.
 */
export function useActiveTrip(): Trip | null {
  const { data } = useLiveQuery(activeTripQuery(db), []);
  return data[0] ?? null;
}
