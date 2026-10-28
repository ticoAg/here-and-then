import { mediaIndex, type PhotoRef } from './media-index';

const cache = new Map<string, Promise<string | null>>();
const MAX_CACHED = 1000;

/**
 * `file://` URI of a cached thumbnail, or null when there is none (original gone or unreadable,
 * no native module). The result is remembered for the session, failures included, so a missing
 * original is not asked for again on every pan.
 */
export function thumbnailUri(photo: PhotoRef, sizePx: number): Promise<string | null> {
  const key = `${photo.sourceKind}|${photo.sourceId}|${sizePx}`;
  let hit = cache.get(key);
  if (!hit) {
    if (cache.size >= MAX_CACHED) cache.delete(cache.keys().next().value!);
    hit = mediaIndex.isSupported()
      ? mediaIndex.getThumbnailUri(photo, sizePx).catch(() => null)
      : Promise.resolve(null);
    cache.set(key, hit);
  }
  return hit;
}
