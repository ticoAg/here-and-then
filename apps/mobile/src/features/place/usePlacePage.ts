import {
  appendNewPhotos,
  type PlacePhotoFilter,
  type PublicPhotoDto,
  type PublicPlaceDto,
} from '@hereandthen/core';
import { useCallback, useEffect, useState } from 'react';

import { ContentApiError, type ContentErrorKind } from '@/features/public-content';

import { fetchPlacePage, type PlaceHint, type PlaceRef } from './place-api';

export type PlacePage = {
  /**
   * The answer for the current filter (its counts, compass and first photos); null while the
   * filter is loading or failed. Place, routes, nearby and favorites do not depend on the filter.
   */
  current: PublicPlaceDto | null;
  /** The latest answer of any filter: what the title and the sections below read. */
  latest: PublicPlaceDto | null;
  /** Photos of the current filter loaded so far, newest first. */
  photos: PublicPhotoDto[];
  hasMore: boolean;
  /** How many pages of the current filter are loaded. */
  pages: number;
  loading: boolean;
  loadingMore: boolean;
  /** Why the first page of the current filter did not load. */
  error: ContentErrorKind | null;
  /** A later page did not load; `loadMore` tries again. */
  moreFailed: boolean;
  loadMore: () => void;
  retry: () => void;
};

/** What was loaded for one request key (a place, a filter and a retry count). */
type Loaded = {
  key: string;
  current: PublicPlaceDto | null;
  photos: PublicPhotoDto[];
  nextCursor: string | null;
  pages: number;
  loadingMore: boolean;
  error: ContentErrorKind | null;
  moreFailed: boolean;
};

const kindOf = (e: unknown): ContentErrorKind =>
  e instanceof ContentApiError ? e.kind : 'offline';

/**
 * Loads a place page for a filter, and further pages of its photos on `loadMore`. Changing the
 * filter starts over (the photos are gone until the new answer arrives, the place stays); an
 * answer for a request that is not current any more is dropped.
 */
export function usePlacePage(
  ref: PlaceRef | null,
  hint: PlaceHint | null,
  filter: PlacePhotoFilter,
): PlacePage {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [latest, setLatest] = useState<PublicPlaceDto | null>(null);
  const [attempt, setAttempt] = useState(0);

  const provider = ref?.provider;
  const providerId = ref?.providerId;
  const { range, slot } = filter;
  const hintLat = hint?.lat;
  const hintLng = hint?.lng;
  const hintName = hint?.name ?? null;
  const key = `${provider}/${providerId}|${range}|${slot}|${attempt}`;

  const request = useCallback(
    (cursor: string | undefined, signal: AbortSignal) => {
      if (!provider || !providerId) return null;
      const placeHint =
        hintLat !== undefined && hintLng !== undefined
          ? { lat: hintLat, lng: hintLng, name: hintName }
          : null;
      return fetchPlacePage(
        { provider, providerId },
        { range, slot },
        {
          hint: placeHint,
          cursor,
          signal,
        },
      );
    },
    [provider, providerId, range, slot, hintLat, hintLng, hintName],
  );

  useEffect(() => {
    const controller = new AbortController();
    request(undefined, controller.signal)
      ?.then((page) => {
        setLatest(page);
        setLoaded({
          key,
          current: page,
          photos: page.photos,
          nextCursor: page.nextCursor,
          pages: 1,
          loadingMore: false,
          error: null,
          moreFailed: false,
        });
      })
      .catch((e: unknown) => {
        if (controller.signal.aborted) return;
        setLoaded({
          key,
          current: null,
          photos: [],
          nextCursor: null,
          pages: 0,
          loadingMore: false,
          error: kindOf(e),
          moreFailed: false,
        });
      });
    return () => controller.abort();
  }, [request, key]);

  // Only an answer for the request that is current counts; older ones are shown as loading.
  const fresh = loaded?.key === key ? loaded : null;
  const cursor = fresh?.nextCursor ?? null;
  const busy = fresh?.loadingMore ?? false;

  const loadMore = useCallback(() => {
    if (cursor === null || busy) return;
    const update = (change: (l: Loaded) => Loaded) =>
      setLoaded((prev) => (prev?.key === key ? change(prev) : prev));
    update((l) => ({ ...l, loadingMore: true, moreFailed: false }));
    request(cursor, new AbortController().signal)
      ?.then((page) => {
        update((l) => ({
          ...l,
          photos: appendNewPhotos(l.photos, page.photos),
          nextCursor: page.nextCursor,
          pages: l.pages + 1,
          loadingMore: false,
        }));
      })
      .catch(() => update((l) => ({ ...l, loadingMore: false, moreFailed: true })));
  }, [cursor, busy, key, request]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  return {
    current: fresh?.current ?? null,
    latest,
    photos: fresh?.photos ?? [],
    hasMore: cursor !== null,
    pages: fresh?.pages ?? 0,
    loading: fresh === null,
    loadingMore: busy,
    error: fresh?.error ?? null,
    moreFailed: fresh?.moreFailed ?? false,
    loadMore,
    retry,
  };
}
