import { photoListQuery, sources } from '@hereandthen/db';
import { eq } from 'drizzle-orm';
import { useLiveQuery } from 'drizzle-orm/expo-sqlite';

import { db } from '@/db';
import type { GalleryParams } from '@/navigation/routes';

/** One row of the gallery and timeline: identity, state, time and the effective position and heading. */
export type PhotoRow = Awaited<ReturnType<typeof photoListQuery>>[number];

/**
 * Every photo of the scope given by the route params (`sourceId`, `status`), newest first. All
 * rows are loaded at once (a row is small) and the lists virtualize the rendering; filters and
 * grouping then work on this array without going back to SQLite.
 */
export function useScopedPhotos(scope: GalleryParams): PhotoRow[] {
  const { sourceId, status } = scope;
  const { data } = useLiveQuery(
    photoListQuery(db, {
      dataSourceId: sourceId,
      statuses: status ? [status] : undefined,
    }),
    [sourceId, status],
  );
  return data;
}

/** The name of a source, for the filter chip; undefined while loading or if it no longer exists. */
export function useSourceName(sourceId: string | undefined): string | undefined {
  const { data } = useLiveQuery(
    db
      .select({ name: sources.name })
      .from(sources)
      .where(eq(sources.id, sourceId ?? '')),
    [sourceId],
  );
  return sourceId ? data[0]?.name : undefined;
}
