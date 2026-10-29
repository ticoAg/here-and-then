import { and, eq, gt } from 'drizzle-orm';
import { createMiddleware } from 'hono/factory';
import { createDb, session, user } from '../db';

/** The signed-in user a request belongs to. */
export type AuthUser = { id: string; name: string; email: string };

/** Variables `requireUser` sets; add it to the app's generic: `new Hono<{ Bindings; Variables }>()`. */
export type AuthVariables = { user: AuthUser };

const BEARER = /^Bearer\s+(\S+)$/i;

/**
 * Hono middleware for routes that need an account. Reads `Authorization: Bearer <session token>`
 * (the raw token Better Auth's bearer plugin gives the app after sign-in), looks the session up
 * in D1, and sets `c.var.user = { id, name, email }`. Any other case (no header, unknown or
 * expired token) answers `401 { error: 'unauthorized' }`. Routes read the user with `c.get('user')`.
 *
 * Better Auth's bearer plugin signs the token it sends (`<token>.<signature>`); the account
 * flow decides what the app stores. This middleware accepts the raw token, and also the signed
 * form by using the part before the first dot (a session token has no dots).
 */
export const requireUser = createMiddleware<{
  Bindings: { DB: D1Database };
  Variables: AuthVariables;
}>(async (c, next) => {
  const header = c.req.header('Authorization');
  const match = header ? BEARER.exec(header) : null;
  if (!match?.[1]) return c.json({ error: 'unauthorized' }, 401);
  const token = match[1].split('.')[0] ?? '';

  const db = createDb(c.env.DB);
  const row = await db
    .select({ id: user.id, name: user.name, email: user.email })
    .from(session)
    .innerJoin(user, eq(user.id, session.userId))
    .where(and(eq(session.token, token), gt(session.expiresAt, new Date())))
    .get();
  if (!row) return c.json({ error: 'unauthorized' }, 401);

  c.set('user', row);
  await next();
});
