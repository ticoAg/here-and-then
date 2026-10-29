import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { consumeInvite } from '../src/auth/invite';
import { newAuthRequestState, settleInvite } from '../src/auth/create-auth';
import { createDb } from '../src/db';
import {
  app,
  codeOf,
  createInvite,
  mockResend,
  sendCode,
  uniqueEmail,
  usedCount,
  verifyCode,
} from './auth-flow';
import { bearer } from './helpers';

afterEach(() => vi.restoreAllMocks());

type ErrorBody = { code?: string; message?: string };
type SignInBody = { token: string; user: { id: string; email: string; name: string } };

/** Runs the whole sign-up and returns the verify response. */
async function signUp(email: string, inviteCode: string, name = '小明') {
  const resend = mockResend();
  const sent = await sendCode(email, 'signUp', { inviteCode, name });
  if (sent.status !== 200) return sent;
  return verifyCode(email, codeOf(resend.mails.at(-1)), { inviteCode, name });
}

describe('sign-up with an invite code', () => {
  it('creates the account, uses the invite once and issues a token requireUser accepts', async () => {
    await createInvite('FRIEND01');
    const email = uniqueEmail();
    const res = await signUp(email, 'friend-01', '  小明  ');
    expect(res.status).toBe(200);
    const body = (await res.json()) as SignInBody;
    expect(body.user).toMatchObject({ email, name: '小明' });
    expect(await usedCount('FRIEND01')).toBe(1);

    // The signed token the bearer plugin hands out, and the raw one inside it.
    const signed = res.headers.get('set-auth-token') ?? '';
    expect(signed).toContain('.');
    for (const token of [signed, body.token]) {
      const me = await app.request('/account/me', { headers: bearer(token) }, env);
      expect(me.status).toBe(200);
      expect(await me.json()).toEqual({ id: body.user.id, name: '小明', email });
    }
  });

  it('sends the mail through Resend with the configured sender', async () => {
    await createInvite('MAILCHK1');
    const resend = mockResend();
    const res = await sendCode(uniqueEmail(), 'signUp', { inviteCode: 'MAILCHK1', name: 'A' });
    expect(res.status).toBe(200);
    expect(resend.mails).toHaveLength(1);
    expect(resend.mails[0]?.from).toBe(env.MAIL_FROM);
    expect(resend.headers[0]?.get('authorization')).toBe(`Bearer ${env.RESEND_API_KEY}`);
    expect(await usedCount('MAILCHK1')).toBe(0); // sending does not use the invite
  });

  it('refuses a sign-up without an invite code, before any mail is sent', async () => {
    const resend = mockResend();
    const res = await sendCode(uniqueEmail(), 'signUp', { name: '小明' });
    expect(res.status).toBe(400);
    expect(((await res.json()) as ErrorBody).code).toBe('INVALID_INVITE');
    expect(resend.mails).toHaveLength(0);
  });

  it('refuses unknown, used-up and expired invite codes', async () => {
    await createInvite('USEDUP01', { maxUses: 2, usedCount: 2 });
    await createInvite('EXPIRED1', { expiresAt: Date.now() - 1000 });
    const resend = mockResend();
    for (const inviteCode of ['NOSUCHCODE', 'USEDUP01', 'EXPIRED1', 'ab', '']) {
      const res = await sendCode(uniqueEmail(), 'signUp', { inviteCode, name: '小明' });
      expect(res.status).toBe(400);
      expect(((await res.json()) as ErrorBody).code).toBe('INVALID_INVITE');
    }
    expect(resend.mails).toHaveLength(0);
  });

  it('accepts an invite that expires in the future and has uses left', async () => {
    await createInvite('MULTI001', { maxUses: 3, usedCount: 1, expiresAt: Date.now() + 60_000 });
    const res = await signUp(uniqueEmail(), 'MULTI001');
    expect(res.status).toBe(200);
    expect(await usedCount('MULTI001')).toBe(2);
  });

  it('requires a display name', async () => {
    await createInvite('NAMED001');
    mockResend();
    for (const name of ['', '   ', 'x'.repeat(41)]) {
      const res = await sendCode(uniqueEmail(), 'signUp', { inviteCode: 'NAMED001', name });
      expect(res.status).toBe(400);
      expect(((await res.json()) as ErrorBody).code).toBe('INVALID_DISPLAY_NAME');
    }
  });

  it('refuses an address that is not an email', async () => {
    mockResend();
    const res = await sendCode('nobody', 'signIn');
    expect(res.status).toBe(400);
    expect(((await res.json()) as ErrorBody).code).toBe('INVALID_EMAIL');
  });

  it('does not create a user from a verify call without a valid invite, and keeps the code', async () => {
    await createInvite('LATE0001');
    const email = uniqueEmail();
    const resend = mockResend();
    await sendCode(email, 'signUp', { inviteCode: 'LATE0001', name: '小明' });
    const otp = codeOf(resend.mails[0]);

    // Without an invite code the sign-up is refused ...
    const bare = await verifyCode(email, otp, { name: '小明' });
    expect(bare.status).toBe(400);
    expect(((await bare.json()) as ErrorBody).code).toBe('INVALID_INVITE');
    // ... and the one-time code was not spent, so the right call still works.
    const ok = await verifyCode(email, otp, { inviteCode: 'LATE0001', name: '小明' });
    expect(ok.status).toBe(200);
  });

  it('refuses the verify step when the invite was used up in between', async () => {
    await createInvite('RACE0001');
    const email = uniqueEmail();
    const resend = mockResend();
    await sendCode(email, 'signUp', { inviteCode: 'RACE0001', name: '小明' });
    await env.DB.prepare('UPDATE invite_codes SET used_count = 1 WHERE code = ?')
      .bind('RACE0001')
      .run();
    const res = await verifyCode(email, codeOf(resend.mails[0]), {
      inviteCode: 'RACE0001',
      name: '小明',
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as ErrorBody).code).toBe('INVALID_INVITE');
    const user = await env.DB.prepare('SELECT id FROM user WHERE email = ?').bind(email).first();
    expect(user).toBeNull();
  });

  it('lets only one of two sign-ups win the last use of a single-use invite', async () => {
    await createInvite('LASTONE1');
    const resend = mockResend();
    const a = uniqueEmail();
    const b = uniqueEmail();
    // Both pass the checks before the mail: the invite is still unused.
    expect((await sendCode(a, 'signUp', { inviteCode: 'LASTONE1', name: 'A' })).status).toBe(200);
    expect((await sendCode(b, 'signUp', { inviteCode: 'LASTONE1', name: 'B' })).status).toBe(200);
    const [otpA, otpB] = resend.mails.map(codeOf);

    const results = await Promise.all([
      verifyCode(a, otpA ?? '', { inviteCode: 'LASTONE1', name: 'A' }),
      verifyCode(b, otpB ?? '', { inviteCode: 'LASTONE1', name: 'B' }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
    expect(await usedCount('LASTONE1')).toBe(1);
    const users = await env.DB.prepare('SELECT email FROM user WHERE email IN (?, ?)')
      .bind(a, b)
      .all();
    expect(users.results).toHaveLength(1); // the loser left no user behind
  });
});

describe('consumeInvite', () => {
  it('hands out exactly max_uses uses under concurrency', async () => {
    await createInvite('CONC0001', { maxUses: 3 });
    const db = createDb(env.DB);
    const results = await Promise.all(
      Array.from({ length: 10 }, () => consumeInvite(db, 'conc-0001', Date.now())),
    );
    expect(results.filter(Boolean)).toHaveLength(3);
    expect(await usedCount('CONC0001')).toBe(3);
  });

  it('refuses an expired invite', async () => {
    await createInvite('EXP00001', { expiresAt: 1000 });
    expect(await consumeInvite(createDb(env.DB), 'EXP00001', 2000)).toBe(false);
    expect(await consumeInvite(createDb(env.DB), 'EXP00001', 500)).toBe(true);
  });
});

describe('settleInvite', () => {
  it('gives a use back when no user was created, and keeps it when one was', async () => {
    await createInvite('SETTLE01', { maxUses: 2 });
    const db = createDb(env.DB);
    await consumeInvite(db, 'SETTLE01', Date.now());
    expect(await usedCount('SETTLE01')).toBe(1);

    const failed = { ...newAuthRequestState(), consumedInvite: 'SETTLE01' };
    await settleInvite(env.DB, failed);
    expect(await usedCount('SETTLE01')).toBe(0);

    await consumeInvite(db, 'SETTLE01', Date.now());
    const created = { ...newAuthRequestState(), consumedInvite: 'SETTLE01', userCreated: true };
    await settleInvite(env.DB, created);
    expect(await usedCount('SETTLE01')).toBe(1);

    await settleInvite(env.DB, newAuthRequestState()); // nothing consumed: nothing happens
    expect(await usedCount('SETTLE01')).toBe(1);
  });
});
