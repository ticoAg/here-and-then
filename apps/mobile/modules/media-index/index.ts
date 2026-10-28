import { Platform } from 'react-native';

import native from './src/MediaIndexModule';
import type { MediaIndex, ScannedPhoto } from './src/MediaIndex.types';

export type * from './src/MediaIndex.types';

const DEFAULT_BATCH_SIZE = 500;

/** The `code` of the error a folder call rejects with when the folder can no longer be read. */
export const FOLDER_ACCESS_ERROR = 'ERR_FOLDER_ACCESS';

export function isFolderAccessError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === FOLDER_ACCESS_ERROR
  );
}

function requireNative() {
  if (!native) throw new Error('MediaIndex native module is not available on this platform.');
  return native;
}

let nextScanId = 0;

/**
 * Runs a native scan that reports photos as `onBatch` events. Batches are handled strictly in
 * order, one at a time, and the returned promise settles only after the last one was handled.
 */
async function runBatched<S extends { count: number }>(
  start: (scanId: string) => Promise<S>,
  onBatch: (photos: ScannedPhoto[]) => void | Promise<void>,
): Promise<S> {
  const module = requireNative();
  const scanId = `scan-${++nextScanId}`;
  let queue: Promise<void> = Promise.resolve();
  let failure: unknown;
  let received = 0;
  const subscription = module.addListener('onBatch', (e) => {
    if (e.scanId !== scanId) return;
    received += e.photos.length;
    queue = queue.then(async () => {
      if (failure !== undefined) return;
      try {
        await onBatch(e.photos satisfies ScannedPhoto[]);
      } catch (error) {
        failure = error ?? new Error('onBatch failed');
      }
    });
  });
  try {
    const summary = await start(scanId);
    // Events and the promise travel separately; make sure every batch has arrived.
    for (let waited = 0; received < summary.count && waited < 5000; waited += 20) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    if (received < summary.count) {
      throw new Error(`MediaIndex: received ${received} of ${summary.count} photos`);
    }
    await queue;
    if (failure !== undefined) throw failure;
    return summary;
  } finally {
    subscription.remove();
  }
}

export const mediaIndex: MediaIndex = {
  isSupported: () => native != null,

  // An adapter may branch on the platform; features must not.
  libraryKind: Platform.OS === 'ios' ? 'photokit' : 'mediastore',

  getPermission: () => requireNative().getPermission(),

  requestPermission: () => requireNative().requestPermission(),

  reselectLimitedPhotos: () => requireNative().reselectLimitedPhotos(),

  scan: ({ cursor = null, batchSize = DEFAULT_BATCH_SIZE, onBatch }) =>
    runBatched((scanId) => requireNative().scan(scanId, cursor, batchSize), onBatch),

  listIds: () => requireNative().listIds(),

  pickFolder: ({ initialFolderRef } = {}) => requireNative().pickFolder(initialFolderRef ?? null),

  listPersistedFolders: () => requireNative().listPersistedFolders(),

  hasFolderAccess: (folderRef) => requireNative().hasFolderAccess(folderRef),

  releaseFolder: (folderRef) => requireNative().releaseFolder(folderRef),

  scanFolder: ({ folderRef, known = {}, batchSize = DEFAULT_BATCH_SIZE, onBatch }) =>
    runBatched(
      (scanId) => requireNative().scanFolder(scanId, folderRef, known, batchSize),
      onBatch,
    ),

  getThumbnailUri: ({ sourceKind, sourceId }, maxSizePx = 256) =>
    requireNative().getThumbnailUri(sourceKind, sourceId, maxSizePx),
};
