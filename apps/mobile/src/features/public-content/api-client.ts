import type { ExploreErrorKind } from '@hereandthen/core';

import { apiUrl, appConfig } from '@/platform/app-config';
import { authProvider } from '@/platform/auth';

// One JSON client for the M4 endpoints (docs/tech-stack.md 7.4): the public content API
// (`GET /public/...`, no login, `viewer` filled in when signed in) and the social endpoints
// (`/social/...`, always signed in). The DTOs and path builders are in `@hereandthen/core`
// `public-blog-api.ts`; this file only moves JSON and says what went wrong. Place pages, the
// public blog, the photographer profile and the same-spot comparison all use it, so they fail in
// the same words.

const TIMEOUT_MS = 15_000;

/**
 * - `notConfigured`: the build has no server; `offline`: not reachable; `timeout`; `aborted`: the
 *   caller's `signal` fired (drop the result); `notFound`: 404 (a blog or photo that is not public
 *   any more); `unauthorized`: 401 (sign in again); `server`: any other non-2xx; `badResponse`:
 *   the answer was not JSON.
 */
export type ContentErrorKind = ExploreErrorKind | 'aborted' | 'notFound' | 'unauthorized';

export class ContentApiError extends Error {
  constructor(
    readonly kind: ContentErrorKind,
    /** HTTP status when the server answered. */
    readonly status: number | null = null,
    /** The `{ error }` text the server sent, if any. */
    readonly code: string | null = null,
  ) {
    super(code ? `${kind}: ${code}` : kind);
    this.name = 'ContentApiError';
  }
}

/** Whether the app has a server to ask. */
export const contentApiAvailable = () => appConfig.features.cloud;

type RequestOptions = {
  signal?: AbortSignal;
  /** `true`: send the session (the call needs an account). `'optional'`: send it when signed in. */
  auth?: boolean | 'optional';
};

async function request<T>(
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  body: unknown,
  options: RequestOptions,
): Promise<T> {
  if (!contentApiAvailable()) throw new ContentApiError('notConfigured');
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, TIMEOUT_MS);
  const onAbort = () => controller.abort();
  if (options.signal?.aborted) controller.abort();
  options.signal?.addEventListener('abort', onAbort);
  try {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (options.auth) Object.assign(headers, await authProvider.authHeaders());
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch(apiUrl(path), {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    if (!response.ok) {
      const failure = (await response.json().catch(() => null)) as { error?: unknown } | null;
      const code = typeof failure?.error === 'string' ? failure.error : null;
      throw new ContentApiError(
        response.status === 404 ? 'notFound' : response.status === 401 ? 'unauthorized' : 'server',
        response.status,
        code,
      );
    }
    try {
      return (await response.json()) as T;
    } catch {
      throw new ContentApiError('badResponse', response.status);
    }
  } catch (e) {
    if (e instanceof ContentApiError) throw e;
    if (options.signal?.aborted) throw new ContentApiError('aborted');
    if (timedOut) throw new ContentApiError('timeout');
    throw new ContentApiError('offline');
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', onAbort);
  }
}

/**
 * GET a public endpoint (`publicBlogPath(id)`, `publicPlacePath(...)`, ... plus a query string).
 * Pass `auth: 'optional'` where the answer has a `viewer`. Rejects with `ContentApiError`.
 */
export function getContent<T>(path: string, options: RequestOptions = {}): Promise<T> {
  return request<T>('GET', path, undefined, options);
}

/** POST a JSON body to a social endpoint (`SOCIAL_FAVORITES_PATH`, ...); sends the session. */
export function postContent<T>(
  path: string,
  body: unknown,
  options: Omit<RequestOptions, 'auth'> = {},
): Promise<T> {
  return request<T>('POST', path, body, { ...options, auth: true });
}

/** DELETE a social resource (`socialCommentPath(id)`); sends the session. */
export function deleteContent<T = { ok: true }>(
  path: string,
  options: Omit<RequestOptions, 'auth'> = {},
): Promise<T> {
  return request<T>('DELETE', path, undefined, { ...options, auth: true });
}
