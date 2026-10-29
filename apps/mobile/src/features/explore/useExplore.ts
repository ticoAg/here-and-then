import {
  INITIAL_EXPLORE_STATE,
  ResponseCache,
  exploreReducer,
  publicQueryFor,
  publicQueryKey,
  type ExploreState,
  type ExploreTab,
  type PublicMapFilters,
  type PublicPhotosResponse,
} from '@hereandthen/core';
import { useCallback, useEffect, useMemo, useReducer, useRef } from 'react';

import type { MapBounds } from '@/platform/photo-map';

import { PublicApiError, fetchPublicPhotos } from './public-api-client';

/** Answers kept per query (box and filters) so flipping layers does not refetch. */
const CACHE_ENTRIES = 20;
/** Cached answers expire, so a photo its owner withdrew is gone from the map within minutes. */
const CACHE_TTL_MS = 5 * 60_000;
const cache = new ResponseCache<PublicPhotosResponse>(CACHE_ENTRIES, CACHE_TTL_MS);

type QueryFilters = Pick<PublicMapFilters, 'recentOnly' | 'headingOnly'>;

export type Explore = {
  state: ExploreState;
  /** Fetch for the current view (在此区域搜索). */
  searchHere: () => void;
  /** Ask again after a failure, skipping the cache. */
  retry: () => void;
  setTab: (tab: ExploreTab) => void;
  select: (id: string | null) => void;
};

/**
 * The public layer's data. While `enabled` it fetches the view's photos when the layer opens and
 * when a filter changes; panning and zooming only set `state.moved` (the 在此区域搜索 button).
 * The last answers are cached per query. At most one request is in flight: a new one aborts the
 * previous. Without `enabled` nothing is requested and the state is reset.
 */
export function useExplore({
  enabled,
  filters,
  bounds,
}: {
  enabled: boolean;
  filters: QueryFilters;
  /** The map's current view, or null until the map has reported it. */
  bounds: MapBounds | null;
}): Explore {
  const [state, dispatch] = useReducer(exploreReducer, INITIAL_EXPLORE_STATE);
  const abort = useRef<AbortController | null>(null);
  const latest = useRef({ bounds, filters });
  useEffect(() => {
    latest.current = { bounds, filters };
  });

  const load = useCallback((box: MapBounds, f: QueryFilters, fresh: boolean) => {
    abort.current?.abort();
    const query = publicQueryFor(box, f, Date.now());
    const key = publicQueryKey(query);
    dispatch({ type: 'request', key, query });
    const hit = fresh ? undefined : cache.get(key, Date.now());
    if (hit) {
      dispatch({ type: 'loaded', key, response: hit });
      return;
    }
    const controller = new AbortController();
    abort.current = controller;
    fetchPublicPhotos(query, controller.signal).then(
      (response) => {
        cache.set(key, response, Date.now());
        dispatch({ type: 'loaded', key, response });
      },
      (e: unknown) => {
        if (e instanceof PublicApiError && e.kind === 'aborted') return;
        dispatch({
          type: 'failed',
          key,
          error: e instanceof PublicApiError && e.kind !== 'aborted' ? e.kind : 'offline',
        });
      },
    );
  }, []);

  // Opening the layer, or switching a filter: fetch for the view (from the cache when it has it).
  const { recentOnly, headingOnly } = filters;
  const hasBounds = bounds !== null;
  useEffect(() => {
    if (!enabled) {
      abort.current?.abort();
      dispatch({ type: 'reset' });
      return;
    }
    const box = latest.current.bounds;
    if (box) load(box, { recentOnly, headingOnly }, false);
  }, [enabled, recentOnly, headingOnly, hasBounds, load]);

  // The view moved: offer 在此区域搜索 once it has left the searched area.
  useEffect(() => {
    if (enabled && bounds) dispatch({ type: 'viewport', bounds });
  }, [enabled, bounds]);

  useEffect(() => () => abort.current?.abort(), []);

  const searchHere = useCallback(() => {
    const { bounds: box, filters: f } = latest.current;
    if (box) load(box, f, false);
  }, [load]);
  const retry = useCallback(() => {
    const { bounds: box, filters: f } = latest.current;
    if (box) load(box, f, true);
  }, [load]);
  const setTab = useCallback((tab: ExploreTab) => dispatch({ type: 'tab', tab }), []);
  const select = useCallback((id: string | null) => dispatch({ type: 'select', id }), []);

  return useMemo(
    () => ({ state, searchHere, retry, setTab, select }),
    [state, searchHere, retry, setTab, select],
  );
}
