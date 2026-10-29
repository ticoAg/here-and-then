import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { isValidDisplayName, normalizeDisplayName } from '@hereandthen/core';

import { requireUser, type AuthVariables } from '../auth/session';
import { createDb, user } from '../db';

/** Mount with `app.route('/account', account)`. Everything here needs a signed-in user. */
export const account = new Hono<{ Bindings: { DB: D1Database }; Variables: AuthVariables }>();

account.use('*', requireUser);

/** The signed-in user: `{ id, name, email }`. `name` is the photographer name on the public map. */
account.get('/me', (c) => c.json(c.get('user')));

/** Renames the user. Body `{ name }`; answers the user, or `400 { error: 'invalidName' }`. */
account.patch('/me', async (c) => {
  const body: unknown = await c.req.json().catch(() => null);
  const name =
    typeof body === 'object' && body !== null && 'name' in body && typeof body.name === 'string'
      ? body.name
      : '';
  if (!isValidDisplayName(name)) return c.json({ error: 'invalidName' }, 400);

  const current = c.get('user');
  const next = normalizeDisplayName(name);
  await createDb(c.env.DB).update(user).set({ name: next }).where(eq(user.id, current.id));
  return c.json({ ...current, name: next });
});
