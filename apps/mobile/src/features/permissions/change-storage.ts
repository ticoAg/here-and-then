import { countReplicasToDelete, type StoragePlan, type StorageState } from '@hereandthen/core';
import {
  changeStorage,
  listPrivacyZonesQuery,
  loadTransitionPhotos,
  photoIdsByStorageQuery,
  toPrivacyZone,
} from '@hereandthen/db';
import { Alert } from 'react-native';

import { db } from '@/db';
import { useSettings } from '@/features/sources/settings-store';

// The only place of the permissions screens that changes the storage state of photos: it goes
// through `changeStorage` (plan + `applyStorageChange`) of @hereandthen/db, in one transaction,
// as docs/tech-stack.md 7.3 requires. Making a photo public is not done here: the publish
// screen applies it after its confirmation.

/**
 * Sets the given photos to `target` (`localOnly` or `cloudPrivate`). Every photo is planned on
 * its own; the returned plan's `summary` says what happened to how many. The Cloud copy quality
 * of new uploads is the setting "Cloud 副本画质".
 */
export function applyStorage(
  ids: readonly string[],
  target: Exclude<StorageState, 'cloudPublic'>,
): StoragePlan {
  const { cloudReplicaQuality } = useSettings.getState();
  return db.transaction((tx) =>
    changeStorage(tx, {
      ids,
      target,
      zones: listPrivacyZonesQuery(tx).all().map(toPrivacyZone),
      replicaQuality: cloudReplicaQuality,
      now: Date.now(),
    }),
  );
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
