import type { CommentBody, PublicCommentDto } from '@hereandthen/core';
import { and, eq, isNull, sql } from 'drizzle-orm';

import { blogs, comments, type Db } from '../db';
import { findPublicBlog, toCommentDto } from '../public/blogs';

// Comments on public blogs (docs/tech-stack.md 7.4, decision 4): plain text, no moderation. The
// author of a comment and the owner of the blog can delete it (a soft delete, so the rate limit
// below still counts it).

/** A user may write this many comments within the window; the next one answers 429. */
export const COMMENT_RATE_LIMIT = 5;
export const COMMENT_RATE_WINDOW_MS = 60_000;

type Result<T> =
  { status: 200 | 201; body: T } | { status: 403 | 404 | 429; body: { error: string } };

export async function addComment(
  db: Db,
  author: { id: string; name: string },
  body: CommentBody,
  now: number,
): Promise<Result<PublicCommentDto>> {
  const blog = await findPublicBlog(db, body.blogId);
  if (!blog) return { status: 404, body: { error: 'not_found' } };

  // The limit and the insert are one statement, so parallel requests cannot all pass the check.
  // A deleted comment still counts (soft delete).
  const id = crypto.randomUUID();
  const inserted = await db.run(sql`
    INSERT INTO comments (id, blog_id, author_id, body, created_at)
    SELECT ${id}, ${blog.id}, ${author.id}, ${body.body}, ${now}
    WHERE (
      SELECT count(*) FROM comments WHERE author_id = ${author.id} AND created_at >= ${now - COMMENT_RATE_WINDOW_MS}
    ) < ${COMMENT_RATE_LIMIT}`);
  if (inserted.meta.changes === 0) return { status: 429, body: { error: 'rate_limited' } };
  return {
    status: 201,
    body: toCommentDto(
      {
        id,
        blogId: blog.id,
        authorId: author.id,
        authorName: author.name,
        body: body.body,
        createdAt: now,
      },
      author.id,
      blog.ownerId,
    ),
  };
}

/**
 * Deletes a comment: allowed for its author and for the owner of the blog it is on, even when
 * the blog is no longer public. Someone else gets 403; a comment that does not exist or is
 * already deleted is 404.
 */
export async function deleteComment(
  db: Db,
  userId: string,
  commentId: string,
  now: number,
): Promise<Result<{ ok: true }>> {
  const row = await db
    .select({ authorId: comments.authorId, ownerId: blogs.ownerId })
    .from(comments)
    .innerJoin(blogs, eq(blogs.id, comments.blogId))
    .where(and(eq(comments.id, commentId), isNull(comments.deletedAt)))
    .get();
  if (!row) return { status: 404, body: { error: 'not_found' } };
  if (userId !== row.authorId && userId !== row.ownerId) {
    return { status: 403, body: { error: 'forbidden' } };
  }
  await db.update(comments).set({ deletedAt: now }).where(eq(comments.id, commentId));
  return { status: 200, body: { ok: true } };
}
