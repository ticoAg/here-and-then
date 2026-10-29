import {
  countReplicasToDelete,
  countWithServerState,
  type StoragePlan,
  type StorageState,
} from '@hereandthen/core';
import {
  changeOwnStorage,
  listPrivacyZonesQuery,
  loadTransitionPhotos,
  photoIdsByStorageQuery,
  toPrivacyZone,
} from '@hereandthen/db';
import { Alert } from 'react-native';

import { db } from '@/db';
import { getAccount, requestSignIn } from '@/features/account/account-store';
import { useSettings } from '@/features/sources/settings-store';

// The only place of the permissions screens that changes the storage state of photos: it goes
// through `changeStorage` (plan + `applyStorageChange`) of @hereandthen/db, in one transaction,
// as docs/tech-stack.md 7.3 requires. Making a photo public is not done here: the publish
// screen applies it after its confirmation.

export type AppliedStorage = {
  plan: StoragePlan;
  /**
   * Photos left as they were because they belong to another account on this phone: the sync
   * engine only works for the signed-in account, so a Cloud change queued for them would never
   * run. They are not in `plan.summary`.
   */
  otherAccount: number;
};

/**
 * Sets the given photos to `target` (`localOnly` or `cloudPrivate`). Every photo is planned on
 * its own; the plan's `summary` says what happened to how many. Only photos without an owner or
 * owned by the signed-in account are changed (`otherAccount` counts the rest). The Cloud copy
 * quality of new uploads is the setting "Cloud 副本画质".
 */
export function applyStorage(
  ids: readonly string[],
  target: Exclude<StorageState, 'cloudPublic'>,
): AppliedStorage {
  const { cloudReplicaQuality } = useSettings.getState();
  const ownerId = getAccount().user?.userId ?? null;
  const { plan, foreign } = db.transaction((tx) =>
    changeOwnStorage(tx, {
      ids,
      target,
      zones: listPrivacyZonesQuery(tx).all().map(toPrivacyZone),
      replicaQuality: cloudReplicaQuality,
      now: Date.now(),
      ownerId,
    }),
  );
  return { plan, otherAccount: foreign };
}

/**
 * Withdrawing photos from Cloud (to private or local only) only reaches the server through the
 * sync engine, which needs an account. When the user is signed out and any of the photos has
 * server-side state, asks to sign in first; false means the user backed out and nothing should be
 * changed. True at once when signed in or when none of the photos is known to the server.
 */
export async function ensureAccountForServerPhotos(ids: readonly string[]): Promise<boolean> {
  if (getAccount().status === 'signedIn') return true;
  if (countWithServerState(loadTransitionPhotos(db, ids)) === 0) return true;
  return requestSignIn('cloudStorage');
}

/** Cloud copies that setting `ids` to local only would delete (decision 5: confirm when above 0). */
export function replicasToDelete(ids: readonly string[]): number {
  return countReplicasToDelete(loadTransitionPhotos(db, ids), 'localOnly');
}

/** Ids of all photos that are Cloud public now. */
export function publicPhotoIds(): string[] {
  return photoIdsByStorageQuery(db, 'cloudPublic')
    .all()
    .map((r) => r.id);
}

/** A two-button confirmation as a promise: true when the user confirmed. */
export function confirm(args: {
  title: string;
  message?: string;
  confirmLabel: string;
  cancelLabel: string;
}): Promise<boolean> {
  return new Promise((resolve) => {
    Alert.alert(
      args.title,
      args.message,
      [
        { text: args.cancelLabel, style: 'cancel', onPress: () => resolve(false) },
        { text: args.confirmLabel, style: 'destructive', onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}
