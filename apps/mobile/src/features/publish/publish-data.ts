import type { NamedPrivacyZone, PublishPhoto } from '@hereandthen/core';
import {
  chunked,
  effectiveLatSql,
  effectiveLngSql,
  listPrivacyZonesQuery,
  photoRecords,
  SQL_IN_CHUNK,
} from '@hereandthen/db';
import { and, inArray, isNull } from 'drizzle-orm';

import { db } from '@/db';
import type { PhotoRef } from '@/platform/media-index';

const c = photoRecords;

export type PublishSelection = {
  /** The photos that still exist, in the order of the ids. */
  photos: PublishPhoto[];
  /** Original references for thumbnails, same order as `photos`. */
  refs: PhotoRef[];
};

/** Loads what the publish page plans with, for the selected ids (deleted or unknown ids drop out). */
export function loadPublishSelection(ids: readonly string[]): PublishSelection {
  const byId = new Map<string, { photo: PublishPhoto; ref: PhotoRef }>();
  for (const chunk of chunked(ids, SQL_IN_CHUNK)) {
    const rows = db
      .select({
        id: c.id,
        sourceKind: c.sourceKind,
        sourceId: c.sourceId,
        storageState: c.storageState,
        replicaState: c.replicaState,
        replicaQuality: c.replicaQuality,
        lat: effectiveLatSql,
        lng: effectiveLngSql,
      })
      .from(c)
      .where(and(isNull(c.deletedAt), inArray(c.id, chunk)))
      .all();
    for (const r of rows) {
      byId.set(r.id, {
        photo: {
          id: r.id,
          storageState: r.storageState,
          replicaState: r.replicaState,
          replicaQuality: r.replicaQuality,
          point: r.lat !== null && r.lng !== null ? { lat: r.lat, lng: r.lng } : null,
        },
        ref: { sourceKind: r.sourceKind, sourceId: r.sourceId },
      });
    }
  }
  const found = ids.flatMap((id) => {
    const hit = byId.get(id);
    return hit ? [hit] : [];
  });
  return { photos: found.map((f) => f.photo), refs: found.map((f) => f.ref) };
}

/** The current privacy zones with their names. */
export function loadNamedZones(): NamedPrivacyZone[] {
  return listPrivacyZonesQuery(db)
    .all()
    .map((z) => ({ name: z.name, lat: z.lat, lng: z.lng, radiusM: z.radiusM }));
}
