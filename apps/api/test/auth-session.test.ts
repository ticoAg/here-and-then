import { env } from 'cloudflare:workers';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';

import {
  optionalUser,
  requireUser,
  type AuthVariables,
  type ViewerVariables,
} from '../src/auth/session';
import { createDb, session } from '../src/db';
import { bearer, createTestUser } from './helpers';

// A tiny app with one protected route, so the middleware is tested on its own.
const app = new Hono<{ Bindings: { DB: D1Database }; Variables: AuthVariables }>();
app.get('/me', requireUser, (c) => c.json(c.get('user')));

const call = (headers: HeadersInit = {}) => app.request('/me', { headers }, { DB: env.DB });

describe('requireUser', () => {
  it('sets the user for a valid session token', async () => {
    const { userId, token, email } = await createTestUser(env, { name: '拍摄者 A' });
    const res = await call(bearer(token));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: userId, name: '拍摄者 A', email });
  });

  it('accepts the signed form of the token (token.signature)', async () => {
    const { userId, token } = await createTestUser(env);
    const res = await call(bearer(`${token}.c2lnbmF0dXJl`));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { id: string }).id).toBe(userId);
  });

  it('answers 401 without a header, with a wrong scheme, or with an unknown token', async () => {
    const bad: Record<string, string>[] = [
      {},
      { Authorization: 'Basic abc' },
      { Authorization: 'Bearer' },
      { Authorization: 'Bearer nope' },
      { Authorization: 'Bearer ' },
    ];
    for (const headers of bad) {
      const res = await call(headers);
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: 'unauthorized' });
    }
  });

  it('answers 401 for an expired session', async () => {
    const { token } = await createTestUser(env, { expiresAt: new Date(Date.now() - 1000) });
    expect((await call(bearer(token))).status).toBe(401);
  });

  it('stops working when the session is deleted (sign-out)', async () => {
    const { token } = await createTestUser(env);
    expect((await call(bearer(token))).status).toBe(200);
    await createDb(env.DB).delete(session);
    expect((await call(bearer(token))).status).toBe(401);
  });

  it('keeps users apart', async () => {
    const a = await createTestUser(env);
    const b = await createTestUser(env);
    const ra = (await (await call(bearer(a.token))).json()) as { id: string };
    const rb = (await (await call(bearer(b.token))).json()) as { id: string };
    expect(ra.id).toBe(a.userId);
    expect(rb.id).toBe(b.userId);
  });
});

describe('optionalUser', () => {
  const open = new Hono<{ Bindings: { DB: D1Database }; Variables: ViewerVariables }>();
  open.get('/blog', optionalUser, (c) => {
    const viewer = c.get('viewer');
    return c.json({ viewer: viewer ? { id: viewer.id, name: viewer.name } : null });
  });
  const look = (headers: HeadersInit = {}) => open.request('/blog', { headers }, { DB: env.DB });

  it('sets the viewer for a valid session and never refuses anyone', async () => {
    const { userId, token, name } = await createTestUser(env);
    expect(await (await look(bearer(token))).json()).toEqual({ viewer: { id: userId, name } });
    const visitors: Record<string, string>[] = [
      {},
      { Authorization: 'Bearer nope' },
      { Authorization: 'Basic abc' },
    ];
    for (const headers of visitors) {
      const res = await look(headers);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ viewer: null });
    }
  });

  it('treats an expired session as a visitor', async () => {
    const { token } = await createTestUser(env, { expiresAt: new Date(Date.now() - 1000) });
    expect(await (await look(bearer(token))).json()).toEqual({ viewer: null });
  });
});

describe('M4 mounts', () => {
  it('keeps the social routes behind an account and the M3 public routes working', async () => {
    const { exports } = await import('cloudflare:workers');
    const fetch = (path: string) => exports.default.fetch(new Request(`http://api.test${path}`));
    expect((await fetch('/social/favorites')).status).toBe(401);
    expect((await fetch('/public/photos?bbox=0,0,1,1')).status).toBe(200);
  });
});
