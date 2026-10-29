import { create } from 'zustand';

/**
 * What the Cloud sync is doing, for screens that want to show it (photo permissions, the account
 * page, a photo's upload state). The engine in `engine.ts` is the only writer. Nothing here is
 * stored: it starts empty at every launch and fills with the first sync.
 */
export type CloudStatus = {
  /** The engine runs: the user is signed in and the build has a server. */
  active: boolean;
  /** A sync pass or the upload queue is working right now. */
  syncing: boolean;
  /** An upload is in flight. */
  uploading: boolean;
  /** Photos waiting for their replica upload (the one in flight included). */
  pendingUploads: number;
  /** Photos whose upload gave up; `retryFailedUploads()` queues them again. */
  failedUploads: number;
  /** Replica deletions the server has not confirmed yet. */
  pendingDeletes: number;
  /** UTC ms of the last sync pass that went through; null before the first. */
  lastSyncAt: number | null;
  /** The last error, as a short code (`network`, `unauthorized`, `http500`, ...); null when fine. */
  lastError: string | null;
  /** Uploads wait for Wi-Fi ("仅在 Wi-Fi 下上传" is on and the device is on mobile data). */
  pausedForWifi: boolean;
  /** The device has no connection. */
  offline: boolean;
};

export const INITIAL_CLOUD_STATUS: CloudStatus = {
  active: false,
  syncing: false,
  uploading: false,
  pendingUploads: 0,
  failedUploads: 0,
  pendingDeletes: 0,
  lastSyncAt: null,
  lastError: null,
  pausedForWifi: false,
  offline: false,
};

export const useCloudStatus = create<CloudStatus>()(() => INITIAL_CLOUD_STATUS);

export function setCloudStatus(patch: Partial<CloudStatus>) {
  useCloudStatus.setState(patch);
}

export function resetCloudStatus() {
  useCloudStatus.setState(INITIAL_CLOUD_STATUS);
}
