import type { FollowBody, FollowResponse, FollowsResponse } from '@hereandthen/core';
import { and, count, desc, eq } from 'drizzle-orm';

import { follows, user, type Db } from '../db';

// Follows: who a signed-in user follows (docs/tech-stack.md 7.4, decision 4). Like favorites the
// request carries the target state.

/** How many authors `GET /social/follows` returns, newest follow first. */
export const FOLLOWS_LIST_MAX = 200;

type Result<T> = { status: 200; body: T } | { status: 400 | 404; body: { error: string } };

export async function setFollow(
  db: Db,
  followerId: string,
  body: FollowBody,
  now: number,
): Promise<Result<FollowResponse>> {
  if (body.userId === followerId) return { status: 400, body: { error: 'cannot_follow_self' } };
  const target = await db.select({ id: user.id }).from(user).where(eq(user.id, body.userId)).get();
  // Unfollowing a user who is gone is still fine; following one is not.
  if (!target && body.following) return { status: 404, body: { error: 'not_found' } };
  if (body.following) {
    await db
      .insert(follows)
      .values({ followerId, followeeId: body.userId, createdAt: now })
      .onConflictDoNothing();
  } else {
    await db
      .delete(follows)
      .where(and(eq(follows.followerId, followerId), eq(follows.followeeId, body.userId)));
  }
  const followers = await db
    .select({ n: count() })
    .from(follows)
    .where(eq(follows.followeeId, body.userId))
    .get();
  return {
    status: 200,
    body: { userId: body.userId, following: body.following, followerCount: followers?.n ?? 0 },
  };
}

export async function listFollows(db: Db, followerId: string): Promise<FollowsResponse> {
  const rows = await db
    .select({ id: user.id, name: user.name })
    .from(follows)
    .innerJoin(user, eq(user.id, follows.followeeId))
    .where(eq(follows.followerId, followerId))
    .orderBy(desc(follows.createdAt))
    .limit(FOLLOWS_LIST_MAX)
    .all();
  return { users: rows };
}
