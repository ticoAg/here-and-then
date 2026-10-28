import {
  sameDayWindow,
  sameDayWithoutLocation,
  suggestLocation,
  type LocationSuggestion,
} from '@hereandthen/core';
import {
  loadPhotosForFix,
  nearestLocatedPhotoQuery,
  photosTakenBetweenQuery,
  type FixPhoto,
} from '@hereandthen/db';
import { useMemo } from 'react';

import { db } from '@/db';
import { deviceName, deviceOffsetMin } from '@/features/photo/format';

export type FixContext = {
  /** The photos being fixed, in the order of the ids; ids that are gone are left out. */
  photos: FixPhoto[];
  /** The photo suggestions and the group are computed from: the first one without a position. */
  anchor: FixPhoto | null;
  /** Offered only when some photo has no position. Applies only after the user confirms. */
  suggestion: (LocationSuggestion & { device: string | null }) | null;
  /** The group of "apply to the same group": same local day, no position, not being edited. */
  groupIds: string[];
  /** Where to open the map when nothing better is known: the closest located photo in time. */
  fallbackCenter: { lat: number; lng: number } | null;
};

/**
 * Everything the fix screen reads from the index, loaded once when it opens (the screen edits
 * a copy, so it does not need live updates).
 */
export function useFixContext(ids: readonly string[]): FixContext {
  const key = ids.join(',');
  return useMemo(() => {
    const photos = loadPhotosForFix(db, ids);
    const anchor = photos.find((p) => p.effectiveLat == null) ?? photos[0] ?? null;
    if (!anchor || anchor.takenAt == null) {
      return { photos, anchor, suggestion: null, groupIds: [], fallbackCenter: null };
    }
    const options = { fallbackOffsetMin: deviceOffsetMin() };
    const nearby = photosTakenBetweenQuery(db, sameDayWindow(anchor.takenAt)).all();
    const found = photos.some((p) => p.effectiveLat == null)
      ? suggestLocation(anchor, nearby, options)
      : null;
    const source = found ? nearby.find((r) => r.id === found.fromPhotoId) : undefined;
    const nearest = nearestLocatedPhotoQuery(db, anchor.takenAt).all()[0];
    return {
      photos,
      anchor,
      suggestion: found
        ? {
            ...found,
            device: source ? deviceName(source.make, source.model) : null,
          }
        : null,
      groupIds: sameDayWithoutLocation(anchor, nearby, ids, options).map((p) => p.id),
      fallbackCenter:
        nearest && nearest.lat != null && nearest.lng != null
          ? { lat: nearest.lat, lng: nearest.lng }
          : null,
    };
    // `ids` is read through `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}
