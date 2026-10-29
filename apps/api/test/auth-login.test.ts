import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { sendLoginCode } from '../src/auth/mail';
import { app, authPost, codeOf, freshIp, mockResend, sendCode, verifyCode } from './auth-flow';
import { bearer, createTestUser } from './helpers';

afterEach(() => vi.restoreAllMocks());

type ErrorBody = { code?: string };
type SignInBody = { token: string; user: { id: string; email: string } };

describe('sign-in with an email code', () => {
  it('signs an existing user in; the token works with requireUser and the session ends on sign-out', async () => {
    const { userId, email } = await createTestUser(env, { name: 'Ann' });
    const resend = mockResend();
    expect((await sendCode(email, 'signIn')).status).toBe(200);
    const res = await verifyCode(email, codeOf(resend.mails[0]));
    expect(res.status).toBe(200);
    const body = (await res.json()) as SignInBody;
    expect(body.user.id).toBe(userId);

    const token = res.headers.get('set-auth-token') ?? '';
    const me = await app.request('/account/me', { headers: bearer(token) }, env);
    expect(me.status).toBe(200);

    const out = await app.request(
      '/auth/sign-out',
      { method: 'POST', headers: { ...bearer(token), 'cf-connecting-ip': freshIp() } },
      env,
    );
    expect(out.status).toBe(200);
    expect((await app.request('/account/me', { headers: bearer(token) }, env)).status).toBe(401);
  });

  it('refuses an address without an account (noAccount) and sends no mail', async () => {
    const resend = mockResend();
    const res = await sendCode('stranger@example.test', 'signIn');
    expect(res.status).toBe(400);
    expect(((await res.json()) as ErrorBody).code).toBe('NO_ACCOUNT');
    expect(resend.mails).toHaveLength(0);
  });

  it('refuses a sign-up for an address that has an account (accountExists)', async () => {
    const { email } = await createTestUser(env);
    const resend = mockResend();
    const res = await sendCode(email, 'signUp', { inviteCode: 'WHATEVER1', name: 'x' });
    expect(res.status).toBe(400);
    expect(((await res.json()) as ErrorBody).code).toBe('ACCOUNT_EXISTS');
    expect(resend.mails).toHaveLength(0);
  });

  it('matches the address without regard to case and spaces', async () => {
    const { email } = await createTestUser(env);
    const resend = mockResend();
    expect((await sendCode(`  ${email.toUpperCase()} `, 'signIn')).status).toBe(200);
    const res = await verifyCode(` ${email.toUpperCase()}`, codeOf(resend.mails[0]));
    expect(res.status).toBe(200);
  });

  it('does not create an account when an unknown address verifies a code without invite', async () => {
    const resend = mockResend();
    const { email } = await createTestUser(env);
    await sendCode(email, 'signIn');
    // A code for one address cannot be replayed for another, and an unknown address needs an invite.
    const res = await verifyCode('other@example.test', codeOf(resend.mails[0]));
    expect(res.status).toBe(400);
    const row = await env.DB.prepare('SELECT id FROM user WHERE email = ?')
      .bind('other@example.test')
      .first();
    expect(row).toBeNull();
  });

  it('refuses a wrong code, and locks the code after three wrong tries', async () => {
    const { email } = await createTestUser(env);
    const resend = mockResend();
    await sendCode(email, 'signIn');
    const otp = codeOf(resend.mails[0]);
    const wrong = otp === '000000' ? '111111' : '000000';
    for (let i = 0; i < 3; i++) {
      const res = await verifyCode(email, wrong);
      expect(res.status).toBe(400);
      expect(((await res.json()) as ErrorBody).code).toBe('INVALID_OTP');
    }
    const locked = await verifyCode(email, otp);
    expect(locked.status).not.toBe(200);
  });

  it('refuses other one-time code kinds (password reset and the like)', async () => {
    mockResend();
    const res = await authPost('/email-otp/send-verification-otp', {
      email: 'a@example.test',
      type: 'forget-password',
    });
    expect(res.status).toBe(400);
  });
});

describe('what the Worker exposes of Better Auth', () => {
  it('serves only the routes the app uses', async () => {
    for (const path of [
      '/sign-up/email',
      '/sign-in/email',
      '/email-otp/verify-email',
      '/email-otp/reset-password',
      '/update-user',
      '/delete-user',
      '/change-email',
      '/list-sessions',
    ]) {
      const res = await authPost(path, {});
      expect(res.status, path).toBe(404);
    }
    const get = await app.request('/auth/get-session', {}, env);
    expect(get.status).toBe(200); // answers null when signed out
  });

  it('accepts the cookie and expo-origin the Expo client sends, and refuses a cookie without an origin', async () => {
    const { email } = await createTestUser(env);
    const resend = mockResend();
    await sendCode(email, 'signIn');
    const res = await verifyCode(email, codeOf(resend.mails[0]));
    const cookie = (res.headers.getSetCookie() ?? [])
      .map((c) => c.split(';')[0])
      .filter(Boolean)
      .join('; ');
    expect(cookie).toContain('session_token=');

    const withOrigin = await app.request(
      '/auth/sign-out',
      {
        method: 'POST',
        headers: { cookie, 'expo-origin': 'hereandthen://', 'cf-connecting-ip': freshIp() },
      },
      env,
    );
    expect(withOrigin.status).toBe(200);

    const resend2 = mockResend();
    await sendCode(email, 'signIn');
    const res2 = await verifyCode(email, codeOf(resend2.mails[0]));
    const cookie2 = (res2.headers.getSetCookie() ?? []).map((c) => c.split(';')[0]).join('; ');
    const noOrigin = await app.request(
      '/auth/sign-out',
      { method: 'POST', headers: { cookie: cookie2, 'cf-connecting-ip': freshIp() } },
      env,
    );
    expect(noOrigin.status).toBe(403);
    const foreign = await app.request(
      '/auth/sign-out',
      {
        method: 'POST',
        headers: { cookie: cookie2, origin: 'https://evil.example', 'cf-connecting-ip': freshIp() },
      },
      env,
    );
    expect(foreign.status).toBe(403);
  });
});

describe('rate limits', () => {
  it('answers 429 after five code requests a minute from one address', async () => {
    const { email } = await createTestUser(env);
    mockResend();
    const ip = freshIp();
    const statuses: number[] = [];
    for (let i = 0; i < 7; i++) statuses.push((await sendCode(email, 'signIn', {}, { ip })).status);
    expect(statuses).toEqual([200, 200, 200, 200, 200, 429, 429]);
    // Another address has its own budget.
    expect((await sendCode(email, 'signIn')).status).toBe(200);
  });

  it('limits code verification the same way, across requests (state lives in D1)', async () => {
    const ip = freshIp();
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      statuses.push((await verifyCode('nobody@example.test', '123456', {}, { ip })).status);
    }
    expect(statuses.at(-1)).toBe(429);
    expect(statuses.slice(0, 5)).not.toContain(429);
  });
});

describe('mail', () => {
  it('words the mail in the language of the request', async () => {
    const { email } = await createTestUser(env);
    const resend = mockResend();
    const ask = (language: string) =>
      sendCode(email, 'signIn', {}, { headers: { 'accept-language': language } });
    await ask('ja-JP,ja;q=0.9,en;q=0.5');
    await ask('zh-CN');
    await ask('fr-FR');
    await ask('de;q=0.9, zh-Hant-TW;q=0.8');
    const subjects = resend.mails.map((m) => m.subject);
    expect(subjects[0]).toContain('認証コード');
    expect(subjects[1]).toContain('验证码');
    expect(subjects[2]).toContain('Your Here & Then code');
    expect(subjects[3]).toContain('验证码');
    for (const mail of resend.mails) {
      expect(mail.text).toContain(codeOf(mail));
      expect(mail.html).toContain(codeOf(mail));
    }
  });

  it('fails the request when Resend refuses the mail', async () => {
    const { email } = await createTestUser(env);
    mockResend(422);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await sendCode(email, 'signIn');
    expect(res.status).toBe(500);
  });

  it('logs the code in dev without an API key, and does not call Resend', async () => {
    const { email } = await createTestUser(env);
    const resend = mockResend();
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const res = await sendCode(
      email,
      'signIn',
      {},
      { env: { ENVIRONMENT: 'dev', RESEND_API_KEY: '' } },
    );
    expect(res.status).toBe(200);
    expect(resend.mails).toHaveLength(0);
    const line = log.mock.calls.map((c) => String(c[0])).find((l) => l.includes(email));
    expect(line).toMatch(/\b\d{6}\b/);
  });

  it('fails in prod without an API key and never logs the code', async () => {
    const { email } = await createTestUser(env);
    const resend = mockResend();
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await sendCode(
      email,
      'signIn',
      {},
      { env: { ENVIRONMENT: 'prod', RESEND_API_KEY: '' } },
    );
    expect(res.status).toBe(500);
    expect(resend.mails).toHaveLength(0);
    expect(log).not.toHaveBeenCalled();
    const text = await res.text();
    expect(text).not.toMatch(/\b\d{6}\b/);
    for (const call of error.mock.calls)
      expect(call.map(String).join(' ')).not.toMatch(/\b\d{6}\b/);
  });

  it('treats an unset environment like prod', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await expect(
      sendLoginCode(
        { RESEND_API_KEY: undefined },
        { to: 'a@example.test', otp: '123456', language: 'en' },
      ),
    ).rejects.toThrow(/RESEND_API_KEY/);
    expect(log).not.toHaveBeenCalled();
  });
});
