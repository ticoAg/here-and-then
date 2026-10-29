import { expoClient } from '@better-auth/expo/client';
import { createAuthClient } from 'better-auth/client';
import { emailOTPClient } from 'better-auth/client/plugins';
import * as SecureStore from 'expo-secure-store';

import { detectLanguage } from '@/i18n';
import { appConfig } from '@/platform/app-config';

import { fromThrown, toAuthError } from './errors';
import {
  AuthError,
  type AuthIntent,
  type AuthProvider,
  type AuthSession,
  type SignUpDetails,
} from './types';

// The real AuthProvider: the Better Auth client against the Worker's `/auth` routes
// (apps/api/src/auth). The session is kept in expo-secure-store, in two places that must agree:
//
// - `expoClient` keeps the session cookie (`<prefix>_cookie`) and sends it with the client's own
//   calls (sign-out).
// - The bearer token the Worker's `requireUser` reads for every other route: the raw session
//   token from the sign-in response, stored under TOKEN_KEY and returned by `authHeaders()`.
//   The Worker accepts the raw token as well as the signed form.
//
// The signed-in user (id, email, name) is stored next to it, so `getSession()` answers from the
// phone without a request: the app opens offline and the UI never waits for the network.
// Mail language: the Worker words the code mail by `Accept-Language`, which is the UI language.

/** Where the Worker mounts Better Auth (`AUTH_BASE_PATH` in apps/api/src/auth/create-auth.ts). */
const AUTH_BASE_PATH = '/auth';
const STORAGE_PREFIX = 'hereandthen';
const TOKEN_KEY = 'hereandthen.auth.token';
const SESSION_KEY = 'hereandthen.auth.session';
/** What `expoClient` writes (`<prefix>_cookie`, `<prefix>_session_data`); emptied on sign-out. */
const EXPO_CLIENT_KEYS = [`${STORAGE_PREFIX}_cookie`, `${STORAGE_PREFIX}_session_data`];
const REQUEST_TIMEOUT_MS = 15_000;

function makeClient() {
  return createAuthClient({
    baseURL: appConfig.apiBaseUrl,
    basePath: AUTH_BASE_PATH,
    plugins: [
      emailOTPClient(),
      expoClient({
        storagePrefix: STORAGE_PREFIX,
        storage: SecureStore,
        // The app keeps the user itself (SESSION_KEY); no cached `/get-session` answer is needed.
        disableCache: true,
      }),
    ],
  });
}

let client: ReturnType<typeof makeClient> | null = null;
const getClient = () => (client ??= makeClient());

type SignInResponse = { token?: string; user?: { id?: string; email?: string; name?: string } };

/** POSTs a JSON body to a Better Auth route; resolves the body, rejects with `AuthError`. */
async function post<T>(path: string, body: Record<string, unknown>): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const { data, error } = await getClient().$fetch<T>(path, {
      method: 'POST',
      body,
      headers: { 'Accept-Language': detectLanguage() },
      signal: controller.signal,
    });
    if (error) {
      const detail = error as { status?: number; code?: string; message?: string };
      throw toAuthError({ status: detail.status, code: detail.code, message: detail.message });
    }
    if (data === null || data === undefined) throw new AuthError('unknown', 'empty response');
    return data;
  } catch (error) {
    throw fromThrown(error);
  } finally {
    clearTimeout(timer);
  }
}

function parseSession(raw: string | null): AuthSession | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null) return null;
    const { userId, email, name } = value as Record<string, unknown>;
    if (typeof userId !== 'string' || typeof email !== 'string' || typeof name !== 'string') {
      return null;
    }
    return userId && email ? { userId, email, name } : null;
  } catch {
    return null;
  }
}

/** Stores a changed display name or email (the account page refreshes them from the Worker). */
export async function updateStoredSession(session: AuthSession): Promise<void> {
  await SecureStore.setItemAsync(SESSION_KEY, JSON.stringify(session));
}

async function forgetLocal(): Promise<void> {
  await Promise.all([
    SecureStore.deleteItemAsync(TOKEN_KEY),
    SecureStore.deleteItemAsync(SESSION_KEY),
    ...EXPO_CLIENT_KEYS.map((key) => SecureStore.setItemAsync(key, '{}')),
  ]);
}

export const authProvider: AuthProvider = {
  isSupported: () => appConfig.features.cloud,

  async getSession() {
    if (!appConfig.features.cloud) return null;
    try {
      const [raw, token] = await Promise.all([
        SecureStore.getItemAsync(SESSION_KEY),
        SecureStore.getItemAsync(TOKEN_KEY),
      ]);
      return token ? parseSession(raw) : null;
    } catch {
      return null;
    }
  },

  async requestCode(email: string, intent: AuthIntent, signUp?: SignUpDetails) {
    if (!appConfig.features.cloud) throw new AuthError('unsupported');
    await post('/email-otp/send-verification-otp', {
      email,
      type: 'sign-in',
      intent,
      ...(intent === 'signUp' && signUp
        ? { inviteCode: signUp.inviteCode, name: signUp.name }
        : {}),
    });
  },

  async verifyCode(email: string, code: string, signUp?: SignUpDetails) {
    if (!appConfig.features.cloud) throw new AuthError('unsupported');
    const response = await post<SignInResponse>('/sign-in/email-otp', {
      email,
      otp: code,
      ...(signUp ? { inviteCode: signUp.inviteCode, name: signUp.name } : {}),
    });
    const { token, user } = response;
    if (!token || !user?.id || !user.email) throw new AuthError('unknown', 'malformed response');
    const session: AuthSession = { userId: user.id, email: user.email, name: user.name ?? '' };
    try {
      await SecureStore.setItemAsync(TOKEN_KEY, token);
      await updateStoredSession(session);
    } catch (error) {
      throw new AuthError('unknown', error instanceof Error ? error.message : 'storage failed');
    }
    return session;
  },

  async signOut() {
    if (appConfig.features.cloud) {
      // Best effort: offline or not, the phone forgets the session. A session the Worker could not
      // be told about expires by itself (30 days).
      const bearer = await authProvider.authHeaders();
      const timeout = new Promise<void>((resolve) => setTimeout(resolve, 5_000));
      const request = getClient()
        .$fetch('/sign-out', { method: 'POST', body: {}, headers: bearer })
        .then(
          () => {},
          () => {},
        );
      await Promise.race([request, timeout]);
    }
    await forgetLocal().catch(() => {});
  },

  async authHeaders() {
    const headers: Record<string, string> = {};
    try {
      const token = await SecureStore.getItemAsync(TOKEN_KEY);
      if (token) headers.Authorization = `Bearer ${token}`;
    } catch {
      // Unreadable storage counts as signed out.
    }
    return headers;
  },
};
