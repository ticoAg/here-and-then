import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import app from '../src/index';
import { bearer, createTestUser } from './helpers';

const call = (method: string, headers: HeadersInit = {}, body?: unknown) =>
  app.request(
    '/account/me',
    {
      method,
      headers: { 'content-type': 'application/json', ...headers },
      ...(method === 'GET' ? {} : { body: JSON.stringify(body) }),
    },
    env,
  );

describe('/account/me', () => {
  it('needs a signed-in user', async () => {
    for (const method of ['GET', 'PATCH']) {
      const res = await call(method, {}, { name: 'x' });
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: 'unauthorized' });
    }
  });

  it('reads the user', async () => {
    const { userId, token, email } = await createTestUser(env, { name: '拍摄者 A' });
    const res = await call('GET', bearer(token));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: userId, name: '拍摄者 A', email });
  });

  it('renames the user, trimming and collapsing spaces', async () => {
    const { userId, token, email } = await createTestUser(env, { name: 'Old' });
    const res = await call('PATCH', bearer(token), { name: '  小   明 ' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: userId, name: '小 明', email });
    const again = await call('GET', bearer(token));
    expect(((await again.json()) as { name: string }).name).toBe('小 明');
  });

  it('refuses an empty, too long or missing name and keeps the old one', async () => {
    const { token } = await createTestUser(env, { name: 'Keep' });
    for (const body of [{ name: '' }, { name: '   ' }, { name: 'x'.repeat(41) }, { name: 3 }, {}]) {
      const res = await call('PATCH', bearer(token), body);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: 'invalidName' });
    }
    const bad = await app.request(
      '/account/me',
      { method: 'PATCH', headers: bearer(token), body: 'not json' },
      env,
    );
    expect(bad.status).toBe(400);
    expect(((await (await call('GET', bearer(token))).json()) as { name: string }).name).toBe(
      'Keep',
    );
  });

  it("changes only the caller's name", async () => {
    const a = await createTestUser(env, { name: 'A' });
    const b = await createTestUser(env, { name: 'B' });
    await call('PATCH', bearer(a.token), { name: 'A2' });
    expect(((await (await call('GET', bearer(b.token))).json()) as { name: string }).name).toBe(
      'B',
    );
  });
});
