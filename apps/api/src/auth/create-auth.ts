import { betterAuth, type BetterAuthPlugin } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { bearer } from 'better-auth/plugins/bearer';
import { emailOTP } from 'better-auth/plugins/email-otp';
import {
  OTP_EXPIRES_IN_SECONDS,
  OTP_LENGTH,
  isValidDisplayName,
  isValidEmail,
  isPlausibleInviteCode,
  normalizeDisplayName,
  normalizeEmail,
} from '@hereandthen/core';

import { account, createDb, session, user, verification, type Db } from '../db';
import { consumeInvite, inviteProblem, refundInvite } from './invite';
import { languageOf, sendLoginCode, type MailEnv } from './mail';
import { d1RateLimitStorage } from './rate-limit';

/** Where Better Auth is mounted (`app.route('/auth', ...)`), also the app client's `basePath`. */
export const AUTH_BASE_PATH = '/auth';

/** The origin the app's requests claim (`expoClient` sends `expo-origin: <scheme>://`). */
export const APP_ORIGIN = 'hereandthen://';

/** What `createAuth` reads from the Worker's bindings. */
export type AuthEnv = MailEnv & {
  DB: D1Database;
  BETTER_AUTH_SECRET: string;
  /** Public URL of the Worker; Better Auth's own base URL. */
  AUTH_BASE_URL?: string;
  PUBLIC_BASE_URL?: string;
};

/**
 * Error codes the app maps to its `AuthErrorCode` (apps/mobile/src/platform/auth/adapter.ts).
 * `INVALID_EMAIL`, `INVALID_OTP`, `OTP_EXPIRED` and `TOO_MANY_ATTEMPTS` are Better Auth's own.
 */
export const ACCOUNT_ERRORS = {
  INVALID_EMAIL: { code: 'INVALID_EMAIL', message: 'Invalid email' },
  NO_ACCOUNT: { code: 'NO_ACCOUNT', message: 'No account for this email' },
  ACCOUNT_EXISTS: { code: 'ACCOUNT_EXISTS', message: 'An account already exists for this email' },
  INVALID_INVITE: { code: 'INVALID_INVITE', message: 'The invite code is not valid' },
  INVALID_DISPLAY_NAME: { code: 'INVALID_DISPLAY_NAME', message: 'The display name is not valid' },
  UNSUPPORTED: { code: 'UNSUPPORTED', message: 'Not supported' },
  MAIL_FAILED: { code: 'MAIL_FAILED', message: 'The email could not be sent' },
} as const;

/**
 * What one request did to invite codes, filled by the hooks of `createAuth` and read by
 * `settleInvite` once the request is over.
 */
export type AuthRequestState = {
  consumedInvite: string | null;
  userCreated: boolean;
  /** Set when the mail could not be sent; Better Auth itself swallows errors of the mail callback. */
  mailFailed: boolean;
};

export const newAuthRequestState = (): AuthRequestState => ({
  consumedInvite: null,
  userCreated: false,
  mailFailed: false,
});

/**
 * Called after the request: a use that was consumed for a sign-up that then failed to create the
 * user (the insert lost a race on the same address, D1 failed) is given back. D1 has no
 * transaction across Better Auth's separate statements, so this is the compensation.
 */
export async function settleInvite(d1: D1Database, state: AuthRequestState): Promise<void> {
  if (state.consumedInvite && !state.userCreated) {
    await refundInvite(createDb(d1), state.consumedInvite);
    state.consumedInvite = null;
  }
}

const asRecord = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
const asString = (value: unknown): string => (typeof value === 'string' ? value : '');

/**
 * The app's requests carry a cookie (kept by `expoClient`) and no `Origin`, which Better Auth's
 * CSRF check refuses; `expoClient` names its origin in `expo-origin` instead. This is the same
 * rule as the server plugin of `@better-auth/expo` (not a dependency of the Worker): take that
 * header as the origin. A web page cannot set it cross-site, because the Worker answers no CORS
 * preflight.
 */
const nativeOrigin: BetterAuthPlugin = {
  id: 'native-origin',
  async onRequest(request) {
    const origin = request.headers.get('expo-origin');
    if (!origin || request.headers.get('origin')) return;
    const headers = new Headers(request.headers);
    headers.set('origin', origin);
    return { request: new Request(request, { headers }) };
  },
};

/**
 * Better Auth for one request. Create it per request: it is cheap, and the bindings of a Worker
 * are only at hand inside a request.
 *
 * - Storage: the foundation's D1 tables through the drizzle adapter; `emailOTP` for the codes
 *   (kept in `verification`); `bearer` so the app can send the session token as a header.
 * - Invite-only sign-up (docs/tech-stack.md 7.3): a code is sent only to an address that matches
 *   what the user is doing (`intent`: `signIn` needs an account, `signUp` needs none, a valid
 *   invite code and a display name); the invite is checked again before the one-time code is
 *   verified, and used when the user row is created.
 * - Rate limits for the code endpoints: 5 sends and 5 verifications per minute and IP, counted in
 *   D1 so that all isolates share them.
 */
export function createAuth(
  env: AuthEnv,
  opts: { requestOrigin?: string; state?: AuthRequestState } = {},
) {
  const state = opts.state ?? newAuthRequestState();
  const db = createDb(env.DB);
  const baseURL =
    env.AUTH_BASE_URL?.trim() ||
    env.PUBLIC_BASE_URL?.trim() ||
    opts.requestOrigin ||
    'http://localhost:8787';

  return betterAuth({
    secret: env.BETTER_AUTH_SECRET,
    baseURL,
    basePath: AUTH_BASE_PATH,
    trustedOrigins: [APP_ORIGIN],
    database: drizzleAdapter(db, {
      provider: 'sqlite',
      schema: { user, session, account, verification },
    }),
    session: { expiresIn: 60 * 60 * 24 * 30, updateAge: 60 * 60 * 24 },
    rateLimit: {
      enabled: true,
      window: 60,
      max: 60,
      customStorage: d1RateLimitStorage(env.DB),
    },
    advanced: { ipAddress: { ipAddressHeaders: ['cf-connecting-ip'] } },
    plugins: [
      nativeOrigin,
      emailOTP({
        otpLength: OTP_LENGTH,
        expiresIn: OTP_EXPIRES_IN_SECONDS,
        allowedAttempts: 3,
        rateLimit: { window: 60, max: 5 },
        async sendVerificationOTP({ email, otp }, ctx) {
          const language = ctx?.request ? languageOf(ctx.request.headers) : 'en';
          try {
            await sendLoginCode(env, { to: email, otp, language });
          } catch (error) {
            // Better Auth would swallow this and answer 200; the `after` hook below turns it into
            // an error, so the app does not wait for a mail that was never sent.
            console.error('[auth] sending the sign-in mail failed:', error);
            state.mailFailed = true;
          }
        },
      }),
      bearer(),
    ],
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path === '/email-otp/send-verification-otp') {
          const body = asRecord(ctx.body);
          if (body.type !== 'sign-in')
            throw APIError.from('BAD_REQUEST', ACCOUNT_ERRORS.UNSUPPORTED);
          const email = normalizeEmail(asString(body.email));
          if (!isValidEmail(email))
            throw APIError.from('BAD_REQUEST', ACCOUNT_ERRORS.INVALID_EMAIL);
          const existing = await ctx.context.internalAdapter.findUserByEmail(email);

          if (body.intent !== 'signUp') {
            if (!existing) throw APIError.from('BAD_REQUEST', ACCOUNT_ERRORS.NO_ACCOUNT);
          } else {
            if (existing) throw APIError.from('BAD_REQUEST', ACCOUNT_ERRORS.ACCOUNT_EXISTS);
            await assertCanSignUp(db, body);
          }
          return { context: { body: { ...body, email } } };
        }

        if (ctx.path === '/sign-in/email-otp') {
          const body = asRecord(ctx.body);
          const email = normalizeEmail(asString(body.email));
          if (!isValidEmail(email))
            throw APIError.from('BAD_REQUEST', ACCOUNT_ERRORS.INVALID_EMAIL);
          // Checked before the one-time code is spent: a rejected sign-up keeps its code.
          if (!(await ctx.context.internalAdapter.findUserByEmail(email))) {
            await assertCanSignUp(db, body);
            return {
              context: {
                body: { ...body, email, name: normalizeDisplayName(asString(body.name)) },
              },
            };
          }
          return { context: { body: { ...body, email } } };
        }
        return;
      }),
      after: createAuthMiddleware(async (ctx) => {
        if (ctx.path === '/email-otp/send-verification-otp' && state.mailFailed) {
          throw APIError.from('INTERNAL_SERVER_ERROR', ACCOUNT_ERRORS.MAIL_FAILED);
        }
      }),
    },
    databaseHooks: {
      user: {
        create: {
          // The only way a user row is made is the email-OTP sign-up, and it costs an invite use.
          async before(newUser, context) {
            const body = asRecord(context?.body);
            const code = asString(body.inviteCode);
            if (context?.path !== '/sign-in/email-otp' || !isPlausibleInviteCode(code)) {
              throw APIError.from('BAD_REQUEST', ACCOUNT_ERRORS.INVALID_INVITE);
            }
            const name = normalizeDisplayName(newUser.name);
            if (!isValidDisplayName(name)) {
              throw APIError.from('BAD_REQUEST', ACCOUNT_ERRORS.INVALID_DISPLAY_NAME);
            }
            // Race-safe: the conditional UPDATE decides, and a lost race creates no user.
            if (!(await consumeInvite(db, code, Date.now()))) {
              throw APIError.from('BAD_REQUEST', ACCOUNT_ERRORS.INVALID_INVITE);
            }
            state.consumedInvite = code;
            return { data: { name } };
          },
          async after() {
            state.userCreated = true;
          },
        },
      },
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;

/** Sign-up needs a valid display name and an invite code that can still be used. */
async function assertCanSignUp(db: Db, body: Record<string, unknown>): Promise<void> {
  if (!isValidDisplayName(asString(body.name))) {
    throw APIError.from('BAD_REQUEST', ACCOUNT_ERRORS.INVALID_DISPLAY_NAME);
  }
  const code = asString(body.inviteCode);
  if (!isPlausibleInviteCode(code) || (await inviteProblem(db, code, Date.now())) !== null) {
    throw APIError.from('BAD_REQUEST', ACCOUNT_ERRORS.INVALID_INVITE);
  }
}
