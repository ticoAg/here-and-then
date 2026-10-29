import { env } from 'cloudflare:workers';
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { getAuthTables } from 'better-auth/db';
import { bearer } from 'better-auth/plugins/bearer';
import { emailOTP } from 'better-auth/plugins/email-otp';
import { getTableColumns, getTableName } from 'drizzle-orm';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';

import { requireUser, type AuthVariables } from '../src/auth/session';
import { account, createDb, session, user, verification } from '../src/db';

const tables = { user, session, account, verification };

/** Better Auth as the account feature configures it: D1 through drizzle, email OTP, bearer. */
function makeAuth(sent: { email: string; otp: string }[]) {
  const db = createDb(env.DB);
  return betterAuth({
    secret: env.BETTER_AUTH_SECRET,
    baseURL: 'http://localhost:8787',
    database: drizzleAdapter(db, { provider: 'sqlite', schema: tables }),
    plugins: [
      emailOTP({
        otpLength: 6,
        async sendVerificationOTP({ email, otp }) {
          sent.push({ email, otp });
        },
      }),
      bearer(),
    ],
  });
}

describe('Better Auth tables', () => {
  it('has every table and field the installed Better Auth expects (emailOTP + bearer)', () => {
    const expected = getAuthTables({
      plugins: [emailOTP({ async sendVerificationOTP() {} }), bearer()],
    });
    expect(Object.keys(expected).sort()).toEqual(Object.keys(tables).sort());
    for (const [model, def] of Object.entries(expected)) {
      const table = tables[model as keyof typeof tables];
      expect(getTableName(table)).toBe(def.modelName);
      const columns = Object.keys(getTableColumns(table));
      // `id` is implicit in Better Auth's definitions.
      expect(columns.sort()).toEqual(['id', ...Object.keys(def.fields)].sort());
    }
  });
});

describe('Better Auth on D1', () => {
  it('signs a new user in with an email code and the session works with requireUser', async () => {
    const sent: { email: string; otp: string }[] = [];
    const auth = makeAuth(sent);
    const email = 'new.user@example.test';

    await auth.api.sendVerificationOTP({ body: { email, type: 'sign-in' } });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.otp).toMatch(/^\d{6}$/);

    const res = await auth.api.signInEmailOTP({
      body: { email, otp: sent[0]?.otp ?? '', name: '新用户' },
      returnHeaders: true,
    });
    expect(res.response.user.email).toBe(email);
    const token = res.headers.get('set-auth-token');
    expect(token).toBeTruthy();

    const app = new Hono<{ Bindings: { DB: D1Database }; Variables: AuthVariables }>();
    app.get('/me', requireUser, (c) => c.json(c.get('user')));
    const me = await app.request(
      '/me',
      { headers: { Authorization: `Bearer ${token}` } },
      { DB: env.DB },
    );
    expect(me.status).toBe(200);
    expect(await me.json()).toEqual({
      id: res.response.user.id,
      name: res.response.user.name,
      email,
    });

    // The raw token (what the session table stores) works as well.
    const raw = decodeURIComponent(token ?? '').split('.')[0];
    const meRaw = await app.request(
      '/me',
      { headers: { Authorization: `Bearer ${raw}` } },
      { DB: env.DB },
    );
    expect(meRaw.status).toBe(200);
  });
});
