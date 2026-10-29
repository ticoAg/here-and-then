import type { LatLng } from './geo';
import { isInAnyPrivacyZone, type PrivacyZone } from './privacy';
import {
  DEFAULT_PUBLIC_OPTIONS,
  type PublicOptions,
  type ReplicaQuality,
  type ReplicaState,
  type StorageState,
} from './public-rules';

// The rules for changing the storage state of photos (产品说明「状态流转规则」). This module only
// plans: `applyStorageChange` in @hereandthen/db writes a plan, and the sync engine reacts to the
// resulting `replica_state`. Nothing here touches the original file.

/** What a photo needs to be planned. `point` is the effective position (correction first). */
export type TransitionPhoto = {
  id: string;
  storageState: StorageState;
  replicaState: ReplicaState;
  point: LatLng | null;
};

/**
 * - `upload`: localOnly -> cloudPrivate. A replica is made.
 * - `uploadAndPublish`: localOnly -> cloudPublic. Upload first, then publish.
 * - `publish`: cloudPrivate -> cloudPublic. No new upload.
 * - `unpublish`: cloudPublic -> cloudPrivate. Taken off the public map, the replica stays.
 * - `deleteReplica`: cloudPrivate / cloudPublic -> localOnly. The replica is deleted.
 * - `skippedPrivacyZone`: target is public but the photo is inside a privacy zone; it keeps its state.
 * - `unchanged`: already in the target state.
 */
export type TransitionAction =
  | 'upload'
  | 'uploadAndPublish'
  | 'publish'
  | 'unpublish'
  | 'deleteReplica'
  | 'skippedPrivacyZone'
  | 'unchanged';

export type PhotoPlan = {
  id: string;
  action: TransitionAction;
  /** The state to write; equals the current one for `skippedPrivacyZone` and `unchanged`. */
  storageState: StorageState;
  /** The state to write; equals the current one for `skippedPrivacyZone` and `unchanged`. */
  replicaState: ReplicaState;
};

export type TransitionSummary = {
  total: number;
  upload: number;
  /** Published without a new upload (private -> public). */
  publish: number;
  uploadAndPublish: number;
  unpublish: number;
  deleteReplica: number;
  skippedPrivacyZone: number;
  unchanged: number;
};

export type StoragePlan = {
  target: StorageState;
  /** Set exactly when `target` is `cloudPublic`. */
  publicOptions: PublicOptions | null;
  /** Size of the replicas that get uploaded by this plan. */
  replicaQuality: ReplicaQuality;
  photos: PhotoPlan[];
  summary: TransitionSummary;
};

export type PlanStorageChangeArgs = {
  photos: readonly TransitionPhoto[];
  target: StorageState;
  zones: readonly PrivacyZone[];
  /** For `cloudPublic`: the choices of the confirmation page. Defaults to `DEFAULT_PUBLIC_OPTIONS`. */
  publicOptions?: PublicOptions;
  /** Replica size for new uploads; the "Cloud 副本画质" setting. Default `original`. */
  replicaQuality?: ReplicaQuality;
};

/**
 * Replica state after the change. A replica is wanted (private / public): keep an existing or
 * queued one, otherwise queue an upload (this also retries a `failed` one and cancels a
 * `pendingDelete`). A replica is not wanted (local only): `none` stays `none`; in every other
 * state a delete is queued, even for `pendingUpload` / `failed`, because an upload may be in
 * flight or half done. The sync engine treats a delete of a missing replica as success.
 */
function nextReplicaState(current: ReplicaState, target: StorageState): ReplicaState {
  if (target === 'localOnly') return current === 'none' ? 'none' : 'pendingDelete';
  return current === 'uploaded' || current === 'pendingUpload' ? current : 'pendingUpload';
}

function actionFor(from: StorageState, to: StorageState): TransitionAction {
  if (from === to) return 'unchanged';
  if (to === 'localOnly') return 'deleteReplica';
  if (to === 'cloudPrivate') return from === 'localOnly' ? 'upload' : 'unpublish';
  return from === 'localOnly' ? 'uploadAndPublish' : 'publish';
}

/**
 * Plans the change of every photo on its own. Photos inside a privacy zone are skipped when the
 * target is public and keep their state. The summary classifies each photo exactly once, so its
 * counts add up to `total`.
 */
export function planStorageChange(args: PlanStorageChangeArgs): StoragePlan {
  const { target, zones } = args;
  const summary: TransitionSummary = {
    total: args.photos.length,
    upload: 0,
    publish: 0,
    uploadAndPublish: 0,
    unpublish: 0,
    deleteReplica: 0,
    skippedPrivacyZone: 0,
    unchanged: 0,
  };
  const photos = args.photos.map((p): PhotoPlan => {
    let action = actionFor(p.storageState, target);
    if (
      target === 'cloudPublic' &&
      action !== 'unchanged' &&
      p.point &&
      isInAnyPrivacyZone(p.point, zones)
    ) {
      action = 'skippedPrivacyZone';
    }
    summary[action] += 1;
    if (action === 'unchanged' || action === 'skippedPrivacyZone') {
      return { id: p.id, action, storageState: p.storageState, replicaState: p.replicaState };
    }
    return {
      id: p.id,
      action,
      storageState: target,
      replicaState: nextReplicaState(p.replicaState, target),
    };
  });
  return {
    target,
    publicOptions: target === 'cloudPublic' ? (args.publicOptions ?? DEFAULT_PUBLIC_OPTIONS) : null,
    replicaQuality: args.replicaQuality ?? 'original',
    photos,
    summary,
  };
}

/** Photos of the selection whose position is inside a privacy zone ("含 N 张隐私区域照片"). */
export function countInPrivacyZones(
  photos: readonly Pick<TransitionPhoto, 'point'>[],
  zones: readonly PrivacyZone[],
): number {
  return photos.filter((p) => p.point !== null && isInAnyPrivacyZone(p.point, zones)).length;
}

/**
 * Cloud replicas that going to `localOnly` would delete ("将删除 N 个云端副本"): photos that are
 * in the cloud and whose copy exists or is on its way. Zero for any other target. The confirmation
 * dialog is shown when this is above zero.
 */
export function countReplicasToDelete(
  photos: readonly Pick<TransitionPhoto, 'storageState' | 'replicaState'>[],
  target: StorageState,
): number {
  if (target !== 'localOnly') return 0;
  return photos.filter((p) => p.storageState !== 'localOnly' && p.replicaState !== 'none').length;
}

/**
 * Photos the server knows about: Cloud private / public, or with a replica on its way or in the
 * cloud (`replica_state` other than `none`). Changing them while signed out would never reach the
 * server, so the app asks for sign-in first.
 */
export function countWithServerState(
  photos: readonly Pick<TransitionPhoto, 'storageState' | 'replicaState'>[],
): number {
  return photos.filter((p) => p.storageState !== 'localOnly' || p.replicaState !== 'none').length;
}

/** The ids of public photos that lie inside a zone: the ones a new or changed zone takes off the map. */
export function publicPhotosInZones(
  photos: readonly TransitionPhoto[],
  zones: readonly PrivacyZone[],
): string[] {
  return photos
    .filter(
      (p) =>
        p.storageState === 'cloudPublic' && p.point !== null && isInAnyPrivacyZone(p.point, zones),
    )
    .map((p) => p.id);
}

/**
 * The plan for a zone change (decision 6): every public photo now inside a zone becomes private
 * at once. The count the user is told is `summary.unpublish`.
 */
export function planZoneEnforcement(
  photos: readonly TransitionPhoto[],
  zones: readonly PrivacyZone[],
): StoragePlan {
  const ids = new Set(publicPhotosInZones(photos, zones));
  return planStorageChange({
    photos: photos.filter((p) => ids.has(p.id)),
    target: 'cloudPrivate',
    zones,
  });
}
