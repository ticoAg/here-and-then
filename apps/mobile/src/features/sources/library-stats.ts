import { libraryStatsQuery } from '@hereandthen/db';

import type { Db } from '@/db';

export type LibraryStats = {
  total: number;
  withGps: number;
  withHeading: number;
  withoutGps: number;
};

/** Counts of the available photos in the index, by effective values (corrections included). */
export function getLibraryStats(db: Db): LibraryStats {
  const row = libraryStatsQuery(db).get();
  return {
    total: row?.total ?? 0,
    withGps: Number(row?.withGps ?? 0),
    withHeading: Number(row?.withHeading ?? 0),
    withoutGps: Number(row?.withoutGps ?? 0),
  };
}
