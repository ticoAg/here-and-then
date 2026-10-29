import type { PrivacyZoneKind } from '@hereandthen/core';
import {
  deletePrivacyZoneQuery,
  insertPrivacyZoneQuery,
  updatePrivacyZoneQuery,
} from '@hereandthen/db';

import { db } from '@/db';
import { getAccount } from '@/features/account/account-store';
import { newId } from '@/platform/ids';

import { enforceZones } from './made-private';

export type ZoneInput = {
  name: string;
  kind: PrivacyZoneKind;
  lat: number;
  lng: number;
  radiusM: number;
};

/**
 * Adds a zone (`id` null) or changes one, then applies it to the photos (decision 6): public
 * photos now inside any zone become Cloud private at once. Needs no account; the zone syncs after
 * the user signs in. Returns the zone's id and how many public photos were made private. Without
 * an account that change is only local until sign-in (`tellMadePrivate` says so).
 */
export function saveZone(args: { id: string | null; input: ZoneInput }): {
  id: string;
  madePrivate: number;
} {
  const now = Date.now();
  const id = args.id ?? newId();
  const madePrivate = db.transaction((tx) => {
    if (args.id === null) {
      insertPrivacyZoneQuery(tx, {
        id,
        // A zone added while signed in is the account's; otherwise it is claimed at sign-in.
        ownerId: getAccount().user?.userId ?? null,
        ...args.input,
        updatedAt: now,
      }).run();
    } else {
      updatePrivacyZoneQuery(tx, { id, patch: args.input, now }).run();
    }
    return enforceZones(tx, now);
  });
  return { id, madePrivate };
}

/**
 * Deletes a zone (soft delete, so the deletion syncs). Photos keep their state: removing a zone
 * never publishes anything.
 */
export function removeZone(id: string): void {
  deletePrivacyZoneQuery(db, { id, now: Date.now() }).run();
}
