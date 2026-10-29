import { publicImagePath, type PublicImageVariant } from '@hereandthen/core';

import type { WebBindings } from './env';

// Public photo URLs. The browser loads the images straight from the API Worker (docs/tech-stack.md
// 7.3: the Worker reads R2, resizes and strips metadata, `Cache-Control: public, max-age=600`), so
// the URLs are absolute and the Content-Security-Policy names that one origin.

/** The origin of `API_PUBLIC_URL` (http or https only), or null when it is unset or not a URL. */
export function apiPublicOrigin(env: Pick<WebBindings, 'API_PUBLIC_URL'>): string | null {
  const value = env.API_PUBLIC_URL?.trim();
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.origin : null;
  } catch {
    return null;
  }
}

/** Absolute URL of a public photo, or null when no API origin is configured. */
export function photoImageUrl(
  origin: string | null,
  photoId: string,
  variant: PublicImageVariant,
): string | null {
  return origin ? `${origin}${publicImagePath(photoId, variant)}` : null;
}
