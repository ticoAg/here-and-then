import { Hono } from 'hono';

import { requireUser, type AuthVariables } from '../auth/session';
import { createDb } from '../db';
import type { Bindings } from '../index';
import { confirmReplica, createUploadUrl, putBlob } from './replica';
import { pullRows, pushRows } from './sync';

// Cloud sync and replica storage (docs/tech-stack.md 7.3). Mounted at `/cloud`.

export const cloud = new Hono<{ Bindings: Bindings; Variables: AuthVariables }>();

/** The body as JSON; null when it is missing or not JSON. */
async function jsonBody(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

// The fallback upload carries its own credential, the token in the URL.
cloud.put('/blobs/:token', (c) => putBlob(c.env, c.req.param('token'), c.req.raw, Date.now()));

cloud.use('/sync/*', requireUser);
cloud.use('/photos/*', requireUser);

cloud.post('/sync/push', async (c) => {
  const result = await pushRows(c.env, c.get('user').id, await jsonBody(c.req.raw), Date.now());
  return c.json(result.body, result.status);
});

cloud.post('/sync/pull', async (c) => {
  const result = await pullRows(createDb(c.env.DB), c.get('user').id, await jsonBody(c.req.raw));
  return c.json(result.body, result.status);
});

cloud.post('/photos/:id/upload-url', async (c) => {
  const result = await createUploadUrl(
    c.env,
    c.get('user').id,
    c.req.param('id'),
    await jsonBody(c.req.raw),
    new URL(c.req.url).origin,
    Date.now(),
  );
  return c.json(result.body, result.status);
});

cloud.post('/photos/:id/replica', async (c) => {
  const result = await confirmReplica(
    c.env,
    c.get('user').id,
    c.req.param('id'),
    await jsonBody(c.req.raw),
  );
  return c.json(result.body, result.status);
});
