import { photoRecords } from '@hereandthen/db';
import { and, isNull, eq, sql } from 'drizzle-orm';
import { useLiveQuery } from 'drizzle-orm/expo-sqlite';
import { useMemo } from 'react';

import { db } from '@/db';
import type { MapPhoto } from '@/platform/photo-map';

/** Indexed photos that have a position. A user-corrected position wins over the original. */
export function useIndexedPhotos(): MapPhoto[] {
  const lat = sql<number | null>`coalesce(${photoRecords.correctedLat}, ${photoRecords.lat})`;
  const lng = sql<number | null>`coalesce(${photoRecords.correctedLng}, ${photoRecords.lng})`;
  const heading = sql<
    number | null
  >`coalesce(${photoRecords.correctedHeadingDeg}, ${photoRecords.headingDeg})`;
  const { data } = useLiveQuery(
    db
      .select({ id: photoRecords.id, lat, lng, headingDeg: heading })
      .from(photoRecords)
      .where(
        and(
          isNull(photoRecords.deletedAt),
          eq(photoRecords.sourceStatus, 'available'),
          sql`coalesce(${photoRecords.correctedLat}, ${photoRecords.lat}) IS NOT NULL`,
          sql`coalesce(${photoRecords.correctedLng}, ${photoRecords.lng}) IS NOT NULL`,
        ),
      ),
  );
  return useMemo(
    () =>
      data.flatMap((r) =>
        r.lat != null && r.lng != null
          ? [{ id: r.id, lat: r.lat, lng: r.lng, headingDeg: r.headingDeg }]
          : [],
      ),
    [data],
  );
}
