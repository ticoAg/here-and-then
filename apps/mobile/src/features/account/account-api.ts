import { apiUrl, appConfig } from '@/platform/app-config';
import { authProvider } from '@/platform/auth';

// The Worker's `/account/me` (apps/api/src/account/routes.ts): who the session belongs to, and the
// display name (拍摄者名). Never rejects: the result says what went wrong.

export type Me = { id: string; name: string; email: string };

export type MeResult =
  | { ok: true; me: Me }
  /** `unauthorized`: the Worker no longer knows this session. `network`: no answer. */
  | { ok: false; reason: 'unauthorized' | 'network' | 'invalidName' | 'unsupported' | 'unknown' };

const TIMEOUT_MS = 15_000;

async function call(method: 'GET' | 'PATCH', body?: { name: string }): Promise<MeResult> {
  if (!appConfig.features.cloud) return { ok: false, reason: 'unsupported' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const headers = await authProvider.authHeaders();
    if (!headers.Authorization) return { ok: false, reason: 'unauthorized' };
    const response = await fetch(apiUrl('/account/me'), {
      method,
      headers: { ...headers, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    if (response.status === 401) return { ok: false, reason: 'unauthorized' };
    if (response.status === 400) return { ok: false, reason: 'invalidName' };
    if (!response.ok) return { ok: false, reason: 'unknown' };
    const me = (await response.json()) as Partial<Me>;
    if (typeof me.id !== 'string' || typeof me.name !== 'string' || typeof me.email !== 'string') {
      return { ok: false, reason: 'unknown' };
    }
    return { ok: true, me: { id: me.id, name: me.name, email: me.email } };
  } catch {
    return { ok: false, reason: 'network' };
  } finally {
    clearTimeout(timer);
  }
}

/** Reads the signed-in user from the Worker. */
export const fetchMe = () => call('GET');

/** Renames the user. `name` is validated by the Worker as well (`isValidDisplayName`). */
export const renameMe = (name: string) => call('PATCH', { name });
