import { photoByMediaStoreIdQuery, recentPhotosQuery } from '@hereandthen/db';
import { useLiveQuery } from 'drizzle-orm/expo-sqlite';
import { useCallback, useMemo, useRef, useState } from 'react';

import { db } from '@/db';
import { startScan } from '@/features/sources/scan-store';
import { mediaPicker, type PickedImage } from '@/platform/media-picker';

import type { PhotoChoice } from './PhotoPanel';

/** "刚拍的": photos taken in the last few hours. */
export const RECENT_WINDOW_MS = 6 * 60 * 60_000;
const RECENT_LIMIT = 16;
/** The most photos one note takes in the form (the database allows more). */
export const NOTE_PHOTO_LIMIT = 9;

function lookup(picked: readonly PickedImage[]) {
  const found: PhotoChoice[] = [];
  const missing: PickedImage[] = [];
  for (const image of picked) {
    const row = image.assetId ? photoByMediaStoreIdQuery(db, image.assetId).all()[0] : undefined;
    if (row) found.push(row);
    else missing.push(image);
  }
  return { found, missing };
}

/**
 * The photos an image-and-text note can take, and the user's selection.
 *
 * Recent photos come from the index (`recentPhotosQuery`), live, so a scan that finishes while the
 * tab is open adds its photos to the strip. Photos picked from the library with the system picker
 * are matched to the index by their MediaStore id. A pick that is not indexed yet (taken since
 * the last scan) triggers an incremental scan and is matched again. What is still not in the index
 * afterwards (the photo is outside the shared part of the library, or not a library photo) cannot
 * be linked, because a note links to `photo_records`: it is left out and counted in `notIndexed`.
 */
export function usePhotoChoices() {
  const [since] = useState(() => Date.now() - RECENT_WINDOW_MS);
  const { data: recent } = useLiveQuery(recentPhotosQuery(db, { since, limit: RECENT_LIMIT }), [
    since,
  ]);
  const [picked, setPicked] = useState<PhotoChoice[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [resolving, setResolving] = useState(false);
  const [notIndexed, setNotIndexed] = useState(0);
  const scanned = useRef(false);

  const choices = useMemo(() => {
    const seen = new Set<string>();
    return [...picked, ...recent].filter((p) => !seen.has(p.id) && !!seen.add(p.id));
  }, [picked, recent]);

  /** Call when the photo tab is first shown: brings the index up to date so "刚拍的" is current. */
  const activate = useCallback(() => {
    if (scanned.current) return;
    scanned.current = true;
    void startScan('auto');
  }, []);

  const toggle = useCallback((id: string) => {
    setSelected((current) =>
      current.includes(id)
        ? current.filter((x) => x !== id)
        : current.length >= NOTE_PHOTO_LIMIT
          ? current
          : [...current, id],
    );
  }, []);

  const pickFromLibrary = useCallback(async () => {
    const room = NOTE_PHOTO_LIMIT - selected.length;
    if (room <= 0) return;
    const images = await mediaPicker.pickImages({ limit: room });
    if (images.length === 0) return;
    setResolving(true);
    setNotIndexed(0);
    try {
      let { found, missing } = lookup(images);
      if (missing.some((m) => m.assetId)) {
        await startScan('auto');
        const again = lookup(missing);
        found = [...found, ...again.found];
        missing = again.missing;
      }
      setPicked((current) => [
        ...found.filter((f) => !current.some((c) => c.id === f.id)),
        ...current,
      ]);
      setSelected((current) =>
        [...current, ...found.map((f) => f.id).filter((id) => !current.includes(id))].slice(
          0,
          NOTE_PHOTO_LIMIT,
        ),
      );
      setNotIndexed(missing.length);
    } finally {
      setResolving(false);
    }
  }, [selected.length]);

  return { choices, selected, resolving, notIndexed, activate, toggle, pickFromLibrary };
}
