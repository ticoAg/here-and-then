import { photoListQuery, type SourceStatus } from '@hereandthen/db';
import { useLiveQuery } from 'drizzle-orm/expo-sqlite';
import { useMemo } from 'react';

import { db } from '@/db';
import type { PhotoRef } from '@/platform/media-index';

/** An indexed photo with a position, as the map and its panel use it. */
export type LocatedPhoto = {
  id: string;
  lat: number;
  lng: number;
  /** Effective heading (a correction wins over the original); null when unknown. */
  headingDeg: number | null;
  takenAt: number | null;
  takenOffsetMin: number | null;
  placeName: string | null;
  /** Null only for the synthetic benchmark photos. */
  source: PhotoRef | null;
  sourceStatus: SourceStatus;
};

/**
 * Every indexed photo that has a position, whatever the state of its original: a deleted or
 * unreadable original stays on the map. Live, so a scan or a correction updates the map.
 */
export function useLocatedPhotos(): LocatedPhoto[] {
  const { data } = useLiveQuery(photoListQuery(db, { location: 'known' }));
  return useMemo(
    () =>
      data.flatMap((r) =>
        r.lat != null && r.lng != null
          ? [
              {
                id: r.id,
                lat: r.lat,
                lng: r.lng,
                headingDeg: r.headingDeg,
                takenAt: r.takenAt,
                takenOffsetMin: r.takenOffsetMin,
                placeName: r.placeName,
                source: { sourceKind: r.sourceKind, sourceId: r.sourceId },
                sourceStatus: r.sourceStatus,
              },
            ]
          : [],
      ),
    [data],
  );
}
