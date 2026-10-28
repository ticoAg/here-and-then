import native from './src/MediaIndexModule';
import type { MediaIndex, ScannedPhoto } from './src/MediaIndex.types';

export type * from './src/MediaIndex.types';

const DEFAULT_BATCH_SIZE = 500;

function requireNative() {
  if (!native) throw new Error('MediaIndex native module is not available on this platform.');
  return native;
}

let nextScanId = 0;

export const mediaIndex: MediaIndex = {
  isSupported: () => native != null,

  getPermission: () => requireNative().getPermission(),

  requestPermission: () => requireNative().requestPermission(),

  async scan({ cursor = null, batchSize = DEFAULT_BATCH_SIZE, onBatch }) {
    const module = requireNative();
    const scanId = `scan-${++nextScanId}`;
    // Batches arrive as events and are handled strictly in order, one at a time.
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
      const summary = await module.scan(scanId, cursor, batchSize);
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
  },

  getThumbnailUri: (sourceId, maxSizePx = 256) =>
    requireNative().getThumbnailUri(sourceId, maxSizePx),
};
