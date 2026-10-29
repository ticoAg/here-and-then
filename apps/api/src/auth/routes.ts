import { Hono } from 'hono';

import {
  AUTH_BASE_PATH,
  createAuth,
  newAuthRequestState,
  settleInvite,
  type AuthEnv,
} from './create-auth';

/**
 * The Better Auth endpoints the app uses, and no others: Better Auth also serves password,
 * email-change, account-deletion and other routes that an invite-only app must not expose.
 * Paths are relative to the mount point.
 */
const ALLOWED = new Map<string, 'GET' | 'POST'>([
  ['/email-otp/send-verification-otp', 'POST'],
  ['/sign-in/email-otp', 'POST'],
  ['/get-session', 'GET'],
  ['/sign-out', 'POST'],
]);

/** Mount with `app.route('/auth', authRoutes)`. */
export const authRoutes = new Hono<{ Bindings: AuthEnv }>();

authRoutes.all('/*', async (c) => {
  const path = c.req.path.slice(AUTH_BASE_PATH.length) || '/';
  if (ALLOWED.get(path) !== c.req.method) return c.json({ error: 'notFound' }, 404);

  const state = newAuthRequestState();
  const auth = createAuth(c.env, { requestOrigin: new URL(c.req.url).origin, state });
  try {
    return await auth.handler(c.req.raw);
  } finally {
    await settleInvite(c.env.DB, state);
  }
});
