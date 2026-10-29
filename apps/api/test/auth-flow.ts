import { env } from 'cloudflare:workers';
import { vi } from 'vitest';

import { inviteCodes, createDb } from '../src/db';
import app, { type Bindings } from '../src/index';

// Helpers for the account tests: the Worker as the app calls it, with Resend mocked.

export type SentMail = { to: string[]; from: string; subject: string; text: string; html: string };

/** Replaces `fetch` with a Resend stand-in. `mails` collects what would have been sent. */
export function mockResend(status = 200) {
  const mails: SentMail[] = [];
  const headers: Headers[] = [];
  const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url !== 'https://api.resend.com/emails') throw new Error(`unexpected fetch to ${url}`);
    mails.push(JSON.parse(String(init?.body)) as SentMail);
    headers.push(new Headers(init?.headers));
    return new Response(status === 200 ? '{"id":"mail-1"}' : '{"message":"nope"}', { status });
  });
  return { mails, headers, spy };
}

/** The six digits of the last mail. */
export function codeOf(mail: SentMail | undefined): string {
  const match = /\b(\d{6})\b/.exec(mail?.text ?? '');
  if (!match?.[1]) throw new Error('no code in the mail');
  return match[1];
}

let ipCounter = 0;
/** A fresh client address: the rate limit is per address, so tests do not eat each other's budget. */
export const freshIp = () => {
  ipCounter += 1;
  return `10.${(ipCounter >> 16) & 255}.${(ipCounter >> 8) & 255}.${ipCounter & 255}`;
};

type Call = { ip?: string; headers?: Record<string, string>; env?: Partial<Bindings> };

/** POST /auth<path> as the app would. */
export function authPost(path: string, body: unknown, call: Call = {}) {
  return app.request(
    `/auth${path}`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'cf-connecting-ip': call.ip ?? freshIp(),
        ...call.headers,
      },
      body: JSON.stringify(body),
    },
    { ...env, ...call.env },
  );
}

export const sendCode = (
  email: string,
  intent: 'signIn' | 'signUp',
  extra: Record<string, unknown> = {},
  call: Call = {},
) =>
  authPost('/email-otp/send-verification-otp', { email, type: 'sign-in', intent, ...extra }, call);

export const verifyCode = (
  email: string,
  otp: string,
  extra: Record<string, unknown> = {},
  call: Call = {},
) => authPost('/sign-in/email-otp', { email, otp, ...extra }, call);

export async function createInvite(
  code: string,
  opts: { maxUses?: number; usedCount?: number; expiresAt?: number | null } = {},
) {
  await createDb(env.DB)
    .insert(inviteCodes)
    .values({
      code,
      maxUses: opts.maxUses ?? 1,
      usedCount: opts.usedCount ?? 0,
      expiresAt: opts.expiresAt ?? null,
      createdAt: Date.now(),
    });
}

export const uniqueEmail = () => `${crypto.randomUUID().slice(0, 8)}@example.test`;

export async function usedCount(code: string): Promise<number | undefined> {
  const row = await env.DB.prepare('SELECT used_count AS n FROM invite_codes WHERE code = ?')
    .bind(code)
    .first<{ n: number }>();
  return row?.n;
}

export { app };
