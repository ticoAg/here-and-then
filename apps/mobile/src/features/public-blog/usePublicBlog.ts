import type { ExploreErrorKind, PublicBlogDto } from '@hereandthen/core';
import { useCallback, useEffect, useReducer, useRef } from 'react';

import { useAccount } from '@/features/account/account-store';

import { ContentApiError } from '../public-content';
import { fetchPublicBlog } from './blog-client';

/**
 * - `loading`: first load; `ready`: the blog; `gone`: 404, the blog is not public (any more);
 *   `error`: could not be loaded, with the reason the screen words.
 */
export type PublicBlogState =
  | { status: 'loading' }
  | { status: 'ready'; data: PublicBlogDto }
  | { status: 'gone' }
  | { status: 'error'; error: ExploreErrorKind | 'unauthorized' };

type Action =
  | { type: 'start' }
  | { type: 'loaded'; data: PublicBlogDto }
  | { type: 'gone' }
  | { type: 'failed'; error: ExploreErrorKind | 'unauthorized' }
  | { type: 'patch'; patch: (data: PublicBlogDto) => PublicBlogDto };

function reducer(state: PublicBlogState, action: Action): PublicBlogState {
  switch (action.type) {
    case 'start':
      return state.status === 'ready' ? state : { status: 'loading' };
    case 'loaded':
      return { status: 'ready', data: action.data };
    case 'gone':
      return { status: 'gone' };
    case 'failed':
      // A refresh that fails keeps what is on screen.
      return state.status === 'ready' ? state : { status: 'error', error: action.error };
    case 'patch':
      return state.status === 'ready' ? { status: 'ready', data: action.patch(state.data) } : state;
  }
}

export type PublicBlog = {
  state: PublicBlogState;
  /** Load again (the retry button); shows the loading state unless the blog is on screen. */
  reload: () => void;
  /** Changes the blog on screen at once (an optimistic favorite, follow or comment count). */
  patch: (patch: (data: PublicBlogDto) => PublicBlogDto) => void;
  /** Reads the blog again without any visible change: the viewer's flags after signing in. */
  refresh: () => Promise<void>;
  /**
   * Call when the user changes something at once (a favorite or follow toggle): a load that
   * started before this is ignored when it arrives, so it cannot put the old flags back over the
   * change. Call `refresh` when the change has settled to read the server's state.
   */
  touch: () => void;
};

/**
 * The public blog `id` (screen 22). It loads when the id changes and again, quietly, when the
 * signed-in user changes, because `viewer` (favorited, following, isAuthor) depends on who asks.
 * At most one request runs; a new one aborts the old.
 */
export function usePublicBlog(id: string): PublicBlog {
  const [state, dispatch] = useReducer(reducer, { status: 'loading' } as PublicBlogState);
  const abort = useRef<AbortController | null>(null);
  const userId = useAccount((s) => s.user?.userId ?? null);
  // Loads and toggles are numbered in the order they start; a load older than the last toggle is
  // stale (e.g. the reload that signing in starts, racing the toggle that asked for the sign-in).
  const clock = useRef(0);
  const touched = useRef(0);

  const load = useCallback(async (blogId: string) => {
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    const ticket = ++clock.current;
    dispatch({ type: 'start' });
    try {
      const data = await fetchPublicBlog(blogId, { signal: controller.signal });
      if (ticket < touched.current) return;
      dispatch({ type: 'loaded', data });
    } catch (e) {
      if (ticket < touched.current) return;
      if (e instanceof ContentApiError) {
        if (e.kind === 'aborted') return;
        if (e.kind === 'notFound') return dispatch({ type: 'gone' });
        return dispatch({
          type: 'failed',
          error: e.kind === 'unauthorized' ? 'unauthorized' : e.kind,
        });
      }
      dispatch({ type: 'failed', error: 'offline' });
    }
  }, []);

  // Load on mount and when the id or the signed-in user changes.
  useEffect(() => {
    void load(id);
    return () => abort.current?.abort();
  }, [id, userId, load]);

  const reload = useCallback(() => void load(id), [id, load]);
  const refresh = useCallback(() => load(id), [id, load]);
  const patch = useCallback(
    (fn: (data: PublicBlogDto) => PublicBlogDto) => dispatch({ type: 'patch', patch: fn }),
    [],
  );
  const touch = useCallback(() => {
    touched.current = ++clock.current;
  }, []);
  return { state, reload, patch, refresh, touch };
}
