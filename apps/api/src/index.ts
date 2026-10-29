import { Hono } from 'hono';

import { account } from './account/routes';
import { authRoutes } from './auth/routes';
import type { AuthVariables, ViewerVariables } from './auth/session';
import { cloud } from './cloud/routes';
import { poi, type PoiBindings } from './poi/routes';
import { publicRoutes } from './public/routes';
import { social } from './social/routes';

export type { AuthUser, AuthVariables, ViewerVariables } from './auth/session';

/** Secrets of the Cloud backend. Never in git: `wrangler secret put`, locally `.dev.vars`. */
export type CloudSecrets = {
  /** Signs sessions and one-time codes (Better Auth). Any long random string. */
  BETTER_AUTH_SECRET: string;
  /** Resend API key, to send the sign-in code mails. */
  RESEND_API_KEY: string;
  /** The `From` address of those mails, on a domain verified in Resend. */
  MAIL_FROM: string;
  /** R2 S3 API credentials, to sign upload URLs for the `PHOTOS` bucket. */
  R2_ACCESS_KEY_ID: string;
  R2_SECRET_ACCESS_KEY: string;
  R2_ACCOUNT_ID: string;
  /** Name of the `PHOTOS` bucket (the S3 API addresses it by name). */
  R2_BUCKET: string;
};

export type Bindings = PoiBindings &
  CloudSecrets & {
    ENVIRONMENT?: 'dev' | 'prod';
    /** D1: accounts, invite codes, Cloud photos, privacy zones. */
    DB: D1Database;
    /** R2: photo replicas, keyed `<owner id>/<photo id>`. Never exposed directly. */
    PHOTOS: R2Bucket;
    /** Cloudflare Images: resizes public photos and strips their metadata. */
    IMAGES: ImagesBinding;
    /** Public URL of this Worker (links in mails and returned image URLs). */
    PUBLIC_BASE_URL?: string;
    /** Base URL Better Auth uses to build its own links; normally the same as `PUBLIC_BASE_URL`. */
    AUTH_BASE_URL?: string;
  };

/**
 * What Hono routes of this Worker are typed with. `user` is set by `requireUser`, `viewer` (the
 * signed-in user or null) by `optionalUser`; never send a user's e-mail from a public route.
 */
export type AppEnv = {
  Bindings: Bindings;
  Variables: Partial<AuthVariables> & Partial<ViewerVariables>;
};

const app = new Hono<AppEnv>();

app.get('/health', (c) => c.json({ status: 'ok', environment: c.env.ENVIRONMENT ?? 'unknown' }));

// POI proxy for the app (Photon behind a KV cache and a rate limit): docs/tech-stack.md 3.4.
app.route('/poi', poi);

// Accounts (docs/tech-stack.md 7.3): Better Auth under /auth, the signed-in user under /account.
app.route('/auth', authRoutes);
app.route('/account', account);

// Cloud sync and photo replicas (docs/tech-stack.md 7.3). Every route needs a signed-in user,
// except the token-signed fallback upload.
app.route('/cloud', cloud);

// Public map: photo listing and images, no login (docs/tech-stack.md 7.3).
app.route('/public', publicRoutes);

// Favorites, follows and comments (docs/tech-stack.md 7.4); every route needs a signed-in user.
app.route('/social', social);

export default app;
