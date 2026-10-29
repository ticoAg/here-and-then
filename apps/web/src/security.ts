import type { MiddlewareHandler } from 'hono';

import type { WebEnv } from './env';
import { apiPublicOrigin } from './images';
import { PAGE_CSS } from './styles';

// Response headers of every page. The pages run no script at all, so the policy is as tight as it
// gets: nothing loads except the inline stylesheet (named by its hash, not `unsafe-inline`),
// images from this site and from the API Worker's public origin, and nothing may frame the page.

async function sha256Base64(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  let binary = '';
  for (const byte of new Uint8Array(digest)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

let styleHash: Promise<string> | undefined;

/** `Content-Security-Policy` for a page: images from `'self'` and the API origin, the page style by hash. */
export async function contentSecurityPolicy(apiOrigin: string | null): Promise<string> {
  styleHash ??= sha256Base64(PAGE_CSS);
  const hash = await styleHash;
  return [
    "default-src 'none'",
    "script-src 'none'",
    `style-src 'sha256-${hash}'`,
    `img-src 'self'${apiOrigin ? ` ${apiOrigin}` : ''}`,
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
    "object-src 'none'",
  ].join('; ');
}

/** Cache policy by kind of answer. Pages are short-lived so withdrawn content disappears within minutes. */
export const CACHE = {
  /** A page: a minute, well under the 10 minutes of the public images (7.3). */
  page: 'public, max-age=60',
  /** The API said 404 or the id is invalid: a withdrawn blog may come back, a new one may appear. */
  missing: 'public, max-age=30',
  /** The API failed: never cached. */
  error: 'no-store',
} as const;

export const securityHeaders: MiddlewareHandler<WebEnv> = async (c, next) => {
  await next();
  c.header('Content-Security-Policy', await contentSecurityPolicy(apiPublicOrigin(c.env)));
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
  c.header('X-Frame-Options', 'DENY');
  c.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), interest-cohort=()');
  // Pages depend on Accept-Language (the page language and the place names).
  c.header('Vary', 'Accept-Language', { append: true });
};
