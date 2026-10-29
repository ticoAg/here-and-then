import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';

import { useAccount } from '@/features/account/account-store';
import { ContentApiError, getContent, type ContentErrorKind } from '@/features/public-content';

export type ResourceState<T> =
  | { status: 'loading' }
  | { status: 'ready'; data: T }
  | { status: 'notFound' }
  | { status: 'error'; kind: Exclude<ContentErrorKind, 'aborted' | 'notFound'> };

export type Resource<T> = {
  state: ResourceState<T>;
  /** Asks again (after an error, or to refresh the viewer's state). */
  reload: () => void;
  /** Changes the loaded data in place (an optimistic follow). Does nothing while not ready. */
  update: (change: (data: T) => T) => void;
  /**
   * Call when the user changes something at once (a follow): a request that started before is
   * ignored when it arrives, so it cannot put the old state back over the change.
   */
  touch: () => void;
  /** Reads the page again without showing the loading state (after a change has settled). */
  refresh: () => void;
};

/**
 * Loads one public endpoint. The answer carries a `viewer`, so the session is sent when there is
 * one, and the request is repeated when the user signs in or out on the way (the 关注 button then
 * shows the true state). A newer request replaces an older one. `path` null loads nothing.
 */
export function useContentResource<T>(
  path: string | null,
  load?: (path: string, signal: AbortSignal) => Promise<T>,
): Resource<T> {
  const [state, setState] = useState<ResourceState<T>>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const userId = useAccount((s) => s.user?.userId ?? null);
  // Requests and changes are numbered in the order they start; a request older than the last
  // change is stale (the reload that signing in starts, racing the follow that asked for it).
  const clock = useRef(0);
  const touched = useRef(0);
  // Reads the latest `load` without restarting the request when the caller passes a new closure.
  const fetchPage = useEffectEvent((url: string, signal: AbortSignal) =>
    load ? load(url, signal) : getContent<T>(url, { signal, auth: 'optional' }),
  );

  useEffect(() => {
    if (path === null) return;
    const controller = new AbortController();
    const ticket = ++clock.current;
    // What is shown stays while the same page refreshes for another viewer.
    fetchPage(path, controller.signal).then(
      (data) => {
        if (!controller.signal.aborted && ticket >= touched.current) {
          setState({ status: 'ready', data });
        }
      },
      (e: unknown) => {
        if (controller.signal.aborted || ticket < touched.current) return;
        const kind = e instanceof ContentApiError ? e.kind : 'offline';
        if (kind === 'aborted') return;
        setState(kind === 'notFound' ? { status: 'notFound' } : { status: 'error', kind });
      },
    );
    return () => controller.abort();
  }, [path, attempt, userId]);

  const reload = useCallback(() => {
    setState({ status: 'loading' });
    setAttempt((n) => n + 1);
  }, []);
  const update = useCallback((change: (data: T) => T) => {
    setState((prev) =>
      prev.status === 'ready' ? { status: 'ready', data: change(prev.data) } : prev,
    );
  }, []);

  const touch = useCallback(() => {
    touched.current = ++clock.current;
  }, []);
  const refresh = useCallback(() => setAttempt((n) => n + 1), []);

  return { state, reload, update, touch, refresh };
}
