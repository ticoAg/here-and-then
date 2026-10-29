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
import { getAccount } from '@/features/account/account-store';
import type { PhotoRef } from '@/platform/media-index';

const c = photoRecords;

export type PublishSelection = {
  /** The photos that still exist, in the order of the ids. */
  photos: PublishPhoto[];
  /** Original references for thumbnails, same order as `photos`. */
  refs: PhotoRef[];
  /**
   * Photos of the selection that belong to another account on this phone and are left out: the
   * sync engine works for the signed-in account only. Zero while signed out (the account is not
   * known yet; `changeOwnStorage` checks again after sign-in).
   */
  otherAccount: number;
};

/** Loads what the publish page plans with, for the selected ids (deleted or unknown ids drop out). */
export function loadPublishSelection(ids: readonly string[]): PublishSelection {
  const signedInAs = getAccount().user?.userId ?? null;
  let otherAccount = 0;
  const byId = new Map<string, { photo: PublishPhoto; ref: PhotoRef }>();
  for (const chunk of chunked(ids, SQL_IN_CHUNK)) {
    const rows = db
      .select({
        id: c.id,
        sourceKind: c.sourceKind,
        sourceId: c.sourceId,
        ownerId: c.ownerId,
        storageState: c.storageState,
        replicaState: c.replicaState,
        replicaQuality: c.replicaQuality,
        publicLocation: c.publicLocation,
        publicHeading: c.publicHeading,
        publicTime: c.publicTime,
        publicDevice: c.publicDevice,
        publicSize: c.publicSize,
        lat: effectiveLatSql,
        lng: effectiveLngSql,
      })
      .from(c)
      .where(and(isNull(c.deletedAt), inArray(c.id, chunk)))
      .all();
    for (const r of rows) {
      if (signedInAs !== null && r.ownerId !== null && r.ownerId !== signedInAs) {
        otherAccount += 1;
        continue;
      }
      byId.set(r.id, {
        photo: {
          id: r.id,
          storageState: r.storageState,
          replicaState: r.replicaState,
          replicaQuality: r.replicaQuality,
          publicChoices: {
            location: r.publicLocation,
            heading: r.publicHeading,
            time: r.publicTime,
            device: r.publicDevice,
            size: r.publicSize,
          },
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
  return { photos: found.map((f) => f.photo), refs: found.map((f) => f.ref), otherAccount };
}

/** The current privacy zones with their names. */
export function loadNamedZones(): NamedPrivacyZone[] {
  return listPrivacyZonesQuery(db)
    .all()
    .map((z) => ({ name: z.name, lat: z.lat, lng: z.lng, radiusM: z.radiusM }));
}
