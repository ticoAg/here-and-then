import {
  PUBLIC_PHOTOS_PATH,
  parsePublicPhotosResponse,
  publicImagePath,
  publicPhotosQueryString,
  type ExploreErrorKind,
  type PublicImageVariant,
  type PublicPhotosQuery,
  type PublicPhotosResponse,
} from '@hereandthen/core';

import { apiUrl, appConfig } from '@/platform/app-config';

// Client of the public map API (docs/tech-stack.md 7.3, `@hereandthen/core` public-api.ts):
// `GET /public/photos` needs no login. Failures are `PublicApiError`s with a kind the panel can
// word; a request replaced by a newer one rejects with `aborted` and is simply dropped.

const TIMEOUT_MS = 10_000;

export class PublicApiError extends Error {
  constructor(
    readonly kind: ExploreErrorKind | 'aborted',
    message?: string,
  ) {
    super(message ?? kind);
    this.name = 'PublicApiError';
  }
}

/** Whether the app has a server to ask. Without one the public layer shows a notice. */
export const publicMapAvailable = () => appConfig.features.cloud;

/** URL of a public photo's image through the Worker (thumb for markers and cards, display to view). */
export const publicImageUrl = (id: string, variant: PublicImageVariant) =>
  apiUrl(publicImagePath(id, variant));

/**
 * Photos in a box. Rejects with `PublicApiError`: `notConfigured` (no server), `aborted` (the
 * caller's `signal` fired), `timeout`, `offline` (no connection), `server` (non-2xx) or
 * `badResponse` (not the contract's shape).
 */
export async function fetchPublicPhotos(
  query: PublicPhotosQuery,
  signal?: AbortSignal,
): Promise<PublicPhotosResponse> {
  if (!publicMapAvailable()) throw new PublicApiError('notConfigured');
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, TIMEOUT_MS);
  const onAbort = () => controller.abort();
  if (signal?.aborted) controller.abort();
  signal?.addEventListener('abort', onAbort);
  try {
    const res = await fetch(apiUrl(`${PUBLIC_PHOTOS_PATH}?${publicPhotosQueryString(query)}`), {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) throw new PublicApiError('server', `The server answered ${res.status}.`);
    const parsed = parsePublicPhotosResponse(await res.json());
    if (!parsed) throw new PublicApiError('badResponse');
    return parsed;
  } catch (e) {
    if (e instanceof PublicApiError) throw e;
    if (signal?.aborted) throw new PublicApiError('aborted');
    if (timedOut) throw new PublicApiError('timeout');
    if (e instanceof SyntaxError) throw new PublicApiError('badResponse');
    throw new PublicApiError('offline');
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}
