import { useEffect, useState } from 'react';

import { mediaIndex, type PhotoRef } from '@/platform/media-index';

export type PhotoImage =
  | { status: 'loading' }
  | { status: 'ready'; uri: string }
  | { status: 'unavailable'; reason: 'unsupported' | 'failed' };

/** Long side of the detail image. Larger than any thumbnail grid; the original is not decoded. */
export const DETAIL_IMAGE_SIZE = 2048;

/**
 * A large rendition of a photo through the media-index adapter. When the original cannot be
 * read (deleted, access revoked, module missing) it settles on `unavailable` instead of throwing.
 */
export function usePhotoImage(
  photo: PhotoRef | null,
  size: number = DETAIL_IMAGE_SIZE,
): PhotoImage {
  const kind = photo?.sourceKind;
  const id = photo?.sourceId;
  const [state, setState] = useState<{ key: string; image: PhotoImage } | null>(null);
  const key = kind && id ? `${kind}/${id}/${size}` : null;
  const supported = mediaIndex.isSupported();

  useEffect(() => {
    if (!kind || !id || !key || !supported) return;
    let cancelled = false;
    mediaIndex.getThumbnailUri({ sourceKind: kind, sourceId: id }, size).then(
      (uri) => {
        if (!cancelled) setState({ key, image: { status: 'ready', uri } });
      },
      () => {
        if (!cancelled) setState({ key, image: { status: 'unavailable', reason: 'failed' } });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [kind, id, key, size, supported]);

  if (!key) return { status: 'unavailable', reason: 'failed' };
  if (!supported) return { status: 'unavailable', reason: 'unsupported' };
  // A result for another photo (the id changed) counts as still loading.
  return state && state.key === key ? state.image : { status: 'loading' };
}
