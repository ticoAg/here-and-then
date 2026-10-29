import type { BetterAuthOptions } from 'better-auth';

type RateLimitStorage = NonNullable<NonNullable<BetterAuthOptions['rateLimit']>['customStorage']>;

const PREFIX = 'rl:';

/**
 * Better Auth's rate limiter on D1, shared by every Worker isolate (its default memory storage is
 * per isolate, which does not limit anything on Workers). Its own `database` storage needs a
 * `rateLimit` table that the M3 schema does not have, so counters live in the `verification`
 * table (documented as "one-time codes and other tokens"), as rows with the id `rl:<key>`.
 *
 * `consume` is one atomic upsert: a fixed window that starts with the first request, a counter in
 * `value` and the window end in `expires_at`. D1 serializes the statements, so concurrent requests
 * each get their own number. Windows that have ended are deleted whenever a new one starts.
 */
export function d1RateLimitStorage(d1: D1Database, now: () => number = Date.now): RateLimitStorage {
  return {
    async consume(key, rule) {
      const t = now();
      const id = `${PREFIX}${key}`;
      const row = await d1
        .prepare(
          `INSERT INTO verification (id, identifier, value, expires_at, created_at, updated_at)
           VALUES (?1, ?1, '1', ?2, ?3, ?3)
           ON CONFLICT (id) DO UPDATE SET
             value = CASE WHEN expires_at <= ?3 THEN '1' ELSE CAST(CAST(value AS INTEGER) + 1 AS TEXT) END,
             expires_at = CASE WHEN expires_at <= ?3 THEN ?2 ELSE expires_at END,
             updated_at = ?3
           RETURNING CAST(value AS INTEGER) AS count, expires_at AS expiresAt`,
        )
        .bind(id, t + rule.window * 1000, t)
        .first<{ count: number; expiresAt: number }>();
      if (!row) return { allowed: true, retryAfter: null };
      if (row.count === 1) {
        await d1
          .prepare(`DELETE FROM verification WHERE id LIKE ?1 AND expires_at < ?2`)
          .bind(`${PREFIX}%`, t)
          .run();
      }
      if (row.count <= rule.max) return { allowed: true, retryAfter: null };
      return { allowed: false, retryAfter: Math.max(1, Math.ceil((row.expiresAt - t) / 1000)) };
    },
  };
}
