import {
  INITIAL_BLOGS_STATE,
  ResponseCache,
  blogsReducer,
  publicBlogsQueryFor,
  publicBlogsQueryKey,
  type BlogsErrorKind,
  type BlogsState,
  type PublicBlogsResponse,
} from '@hereandthen/core';
import { useCallback, useEffect, useMemo, useReducer, useRef } from 'react';

import type { MapBounds } from '@/platform/photo-map';

import { ContentApiError } from '../public-content';
import { fetchPublicBlogs } from '../public-blog/blog-client';

/** Answers kept per query, like the photos of the public layer. */
const CACHE_ENTRIES = 20;
/** Cached answers expire, so a blog its author withdrew is gone from the map within minutes. */
const CACHE_TTL_MS = 5 * 60_000;
const cache = new ResponseCache<PublicBlogsResponse>(CACHE_ENTRIES, CACHE_TTL_MS);

export type ExploreBlogs = {
  state: BlogsState;
  /** Fetch for the current view (在此区域搜索). */
  searchHere: () => void;
  /** Ask again after a failure, skipping the cache. */
  retry: () => void;
  select: (id: string | null) => void;
};

/** What the panel words for a failed request. */
function errorKind(e: unknown): BlogsErrorKind {
  if (e instanceof ContentApiError) {
    switch (e.kind) {
      case 'notConfigured':
      case 'offline':
      case 'timeout':
      case 'badResponse':
        return e.kind;
      default:
        return 'server';
    }
  }
  return 'offline';
}

/**
 * The public blogs of the map's 路线 and 游记 tabs, the same way `useExplore` serves the photos:
 * while `enabled` it fetches the view's blogs when the tabs open; panning and zooming only set
 * `state.moved` (the 在此区域搜索 button); answers are cached per query for five minutes; at most
 * one request is in flight. Without `enabled` nothing is requested and the state is reset.
 */
export function useExploreBlogs({
  enabled,
  bounds,
}: {
  enabled: boolean;
  /** The map's current view, or null until the map has reported it. */
  bounds: MapBounds | null;
}): ExploreBlogs {
  const [state, dispatch] = useReducer(blogsReducer, INITIAL_BLOGS_STATE);
  const abort = useRef<AbortController | null>(null);
  const latest = useRef(bounds);
  useEffect(() => {
    latest.current = bounds;
  });

  const load = useCallback((box: MapBounds, fresh: boolean) => {
    abort.current?.abort();
    const query = publicBlogsQueryFor(box);
    const key = publicBlogsQueryKey(query);
    dispatch({ type: 'request', key, query });
    const hit = fresh ? undefined : cache.get(key, Date.now());
    if (hit) {
      dispatch({ type: 'loaded', key, response: hit });
      return;
    }
    const controller = new AbortController();
    abort.current = controller;
    fetchPublicBlogs(query, { signal: controller.signal }).then(
      (response) => {
        cache.set(key, response, Date.now());
        dispatch({ type: 'loaded', key, response });
      },
      (e: unknown) => {
        if (e instanceof ContentApiError && e.kind === 'aborted') return;
        dispatch({ type: 'failed', key, error: errorKind(e) });
      },
    );
  }, []);

  // Opening the tabs: fetch for the view (from the cache when it has it).
  const hasBounds = bounds !== null;
  useEffect(() => {
    if (!enabled) {
      abort.current?.abort();
      dispatch({ type: 'reset' });
      return;
    }
    const box = latest.current;
    if (box) load(box, false);
  }, [enabled, hasBounds, load]);

  // The view moved: offer 在此区域搜索 once it has left the searched area.
  useEffect(() => {
    if (enabled && bounds) dispatch({ type: 'viewport', bounds });
  }, [enabled, bounds]);

  useEffect(() => () => abort.current?.abort(), []);

  const searchHere = useCallback(() => {
    if (latest.current) load(latest.current, false);
  }, [load]);
  const retry = useCallback(() => {
    if (latest.current) load(latest.current, true);
  }, [load]);
  const select = useCallback((id: string | null) => dispatch({ type: 'select', id }), []);

  return useMemo(() => ({ state, searchHere, retry, select }), [state, searchHere, retry, select]);
}
