import {
  boxContains,
  computePublicFields,
  privacyZoneBox,
  type PrivacyZone,
  type PublicFields,
  type PublicSourceRow,
} from '@hereandthen/core';
import { and, inArray, isNull } from 'drizzle-orm';

import { privacyZones, type CloudPhotoRow, type Db } from '../db';

// The second line of defence of the public routes. `pub_*` columns are computed when a photo or
// the owner's privacy zones are written (docs/tech-stack.md 7.3), but a public route never takes
// them on trust: before a photo leaves the server, what it shows is derived again from the
// stored source columns and the owner's zones as they are now. The `pub_*` columns only narrow
// the candidates in SQL (area, date, direction filters, ordering).

/** D1 allows 100 bound parameters per statement. */
const IN_CHUNK = 90;

/** The columns of a stored photo that the visibility check reads. Never sent to a client. */
export type VisibilityRow = Pick<
  CloudPhotoRow,
  | 'ownerId'
  | 'deletedAt'
  | 'storageState'
  | 'replicaState'
  | 'lat'
  | 'lng'
  | 'correctedLat'
  | 'correctedLng'
  | 'headingDeg'
  | 'correctedHeadingDeg'
  | 'takenAt'
  | 'takenOffsetMin'
  | 'make'
  | 'model'
  | 'focalLengthMm'
  | 'publicLocation'
  | 'publicHeading'
  | 'publicTime'
  | 'publicDevice'
>;

/** The current (not deleted) privacy zones of each of the owners. */
export async function loadZonesByOwner(
  db: Db,
  ownerIds: readonly string[],
): Promise<Map<string, PrivacyZone[]>> {
  const byOwner = new Map<string, PrivacyZone[]>();
  const unique = [...new Set(ownerIds)];
  for (let i = 0; i < unique.length; i += IN_CHUNK) {
    const rows = await db
      .select({
        ownerId: privacyZones.ownerId,
        lat: privacyZones.lat,
        lng: privacyZones.lng,
        radiusM: privacyZones.radiusM,
      })
      .from(privacyZones)
      .where(
        and(
          inArray(privacyZones.ownerId, unique.slice(i, i + IN_CHUNK)),
          isNull(privacyZones.deletedAt),
        ),
      )
      .all();
    for (const { ownerId, ...zone } of rows) {
      const list = byOwner.get(ownerId) ?? [];
      list.push(zone);
      byOwner.set(ownerId, list);
    }
  }
  return byOwner;
}

/**
 * What the photo shows to the public right now: `computePublicFields` on the stored source
 * columns with the owner's current zones. The exact effective position is tested against each
 * zone's bounding box first (cheap), then `computePublicFields` runs the exact distance test on
 * the zones that remain. A deleted photo shows nothing (`visible` false, every field empty).
 */
export function publicFieldsOf(row: VisibilityRow, zones: readonly PrivacyZone[]): PublicFields {
  const source: PublicSourceRow = row;
  if (row.deletedAt !== null)
    return computePublicFields({ ...source, storageState: 'localOnly' }, []);
  const corrected = row.correctedLat != null && row.correctedLng != null;
  const lat = corrected ? row.correctedLat : row.lat;
  const lng = corrected ? row.correctedLng : row.lng;
  const near =
    lat == null || lng == null
      ? zones
      : zones.filter((z) => boxContains(privacyZoneBox(z), lat, lng));
  return computePublicFields(source, near);
}

/** True when the photo may be public right now (see `publicFieldsOf`). */
export function isPubliclyVisible(row: VisibilityRow, zones: readonly PrivacyZone[]): boolean {
  return publicFieldsOf(row, zones).visible;
}
