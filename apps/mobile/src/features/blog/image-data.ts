import { blogPhotoRefs } from '@hereandthen/db';
import { File } from 'expo-file-system';

import { db } from '@/db';
import { mediaIndex } from '@/platform/media-index';

/** Long side in px of the thumbnails the editor shows (the cover is the largest picture on screen). */
export const EDITOR_THUMB_PX = 448;

/**
 * Pictures for the editor, which runs in a WebView. The WebView cannot be trusted to open
 * `file://` addresses of the cache (the page may come from the dev server, and Android's file
 * access rules differ by version), so each photo goes over as a small JPEG in a `data:` address.
 * The thumbnail comes from the same cache as the gallery's; a photo that is gone, unreadable or
 * not on this phone gives null (the editor draws a placeholder).
 */
export async function loadImageData(
  ids: readonly string[],
): Promise<Record<string, string | null>> {
  const refs = new Map(blogPhotoRefs(db, ids).map((r) => [r.id, r]));
  const out: Record<string, string | null> = {};
  await Promise.all(
    ids.map(async (id) => {
      const ref = refs.get(id);
      if (!ref) {
        out[id] = null;
        return;
      }
      try {
        const uri = await mediaIndex.getThumbnailUri(
          { sourceKind: ref.sourceKind, sourceId: ref.sourceId },
          EDITOR_THUMB_PX,
        );
        out[id] = `data:image/jpeg;base64,${await new File(uri).base64()}`;
      } catch {
        out[id] = null;
      }
    }),
  );
  return out;
}
