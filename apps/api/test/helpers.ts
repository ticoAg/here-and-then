import type { Bindings } from '../src/index';
import { createDb, session, user } from '../src/db';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Inserts a user and a live session straight into D1 (no mail, no one-time code), for tests of
 * authenticated routes. Send `Authorization: Bearer ${token}`. Each call makes a new user unless
 * `email` repeats (which throws, the address is unique).
 */
export async function createTestUser(
  env: Pick<Bindings, 'DB'>,
  opts: { name?: string; email?: string; expiresAt?: Date } = {},
): Promise<{ userId: string; token: string; name: string; email: string }> {
  const id = crypto.randomUUID();
  const name = opts.name ?? `Tester ${id.slice(0, 4)}`;
  const email = opts.email ?? `${id}@example.test`;
  const token = `test-${crypto.randomUUID().replaceAll('-', '')}`;
  const db = createDb(env.DB);
  await db.batch([
    db.insert(user).values({ id, name, email, emailVerified: true }),
    db.insert(session).values({
      id: crypto.randomUUID(),
      userId: id,
      token,
      expiresAt: opts.expiresAt ?? new Date(Date.now() + 30 * DAY_MS),
    }),
  ]);
  return { userId: id, token, name, email };
}

export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
