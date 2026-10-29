import { and, eq, gt, isNull, or, sql } from 'drizzle-orm';
import { normalizeInviteCode } from '@hereandthen/core';

import { inviteCodes, type Db } from '../db';

/** Why an invite code cannot be used. The app shows one message (`invalidInvite`) for all. */
export type InviteProblem = 'unknown' | 'usedUp' | 'expired';

/**
 * Looks the code up without using it (the checks before a mail is sent and before the one-time
 * code is verified). Returns null when the code is usable right now. The authoritative check is
 * `consumeInvite`: between the two, someone else can take the last use.
 */
export async function inviteProblem(
  db: Db,
  rawCode: string,
  now: number,
): Promise<InviteProblem | null> {
  const row = await db
    .select()
    .from(inviteCodes)
    .where(eq(inviteCodes.code, normalizeInviteCode(rawCode)))
    .get();
  if (!row) return 'unknown';
  if (row.expiresAt !== null && row.expiresAt <= now) return 'expired';
  if (row.usedCount >= row.maxUses) return 'usedUp';
  return null;
}

/**
 * Uses the code once. One conditional UPDATE, so two sign-ups racing for the last use cannot both
 * win: D1 runs the statements one after the other and the second one matches no row. Returns
 * whether this call got a use.
 */
export async function consumeInvite(db: Db, rawCode: string, now: number): Promise<boolean> {
  const result = await db
    .update(inviteCodes)
    .set({ usedCount: sql`${inviteCodes.usedCount} + 1` })
    .where(
      and(
        eq(inviteCodes.code, normalizeInviteCode(rawCode)),
        sql`${inviteCodes.usedCount} < ${inviteCodes.maxUses}`,
        or(isNull(inviteCodes.expiresAt), gt(inviteCodes.expiresAt, now)),
      ),
    )
    .run();
  return (result.meta.changes ?? 0) > 0;
}

/** Gives a use back, when a sign-up consumed it but no user came out of it. */
export async function refundInvite(db: Db, rawCode: string): Promise<void> {
  await db
    .update(inviteCodes)
    .set({ usedCount: sql`${inviteCodes.usedCount} - 1` })
    .where(and(eq(inviteCodes.code, normalizeInviteCode(rawCode)), gt(inviteCodes.usedCount, 0)))
    .run();
}
