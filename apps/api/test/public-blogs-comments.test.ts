import { env, exports } from 'cloudflare:workers';
import type { PublicCommentsResponse } from '@hereandthen/core';
import { paragraph } from '@hereandthen/blog-schema';
import { beforeEach, describe, expect, it } from 'vitest';

import { comments, createDb } from '../src/db';
import { bearer, createTestUser } from './helpers';
import { addBlog, clearBlogs, oneDay } from './public-blogs-fixtures';

async function get(path: string, headers: HeadersInit = {}) {
  const res = await exports.default.fetch(new Request(`http://example.com${path}`, { headers }));
  const text = await res.text();
  return { res, text, json: <T>() => JSON.parse(text) as T };
}

beforeEach(async () => {
  await clearBlogs(env);
});

describe('GET /public/blogs/:id/comments', () => {
  it('lists comments newest first with their authors, and pages', async () => {
    const owner = await createTestUser(env);
    const kai = await createTestUser(env, { name: 'Kai' });
    await addBlog(env, owner.userId, 'b1', oneDay(paragraph('Hi')));
    await createDb(env.DB)
      .insert(comments)
      .values(
        [1, 2, 3, 4, 5].map((n) => ({
          id: `c${n}`,
          blogId: 'b1',
          authorId: kai.userId,
          body: `comment ${n}`,
          // c4 and c5 share a time: the id breaks the tie.
          createdAt: Math.min(n, 4) * 1000,
        })),
      );

    const first = (await get('/public/blogs/b1/comments?limit=2')).json<PublicCommentsResponse>();
    expect(first.comments.map((c) => c.id)).toEqual(['c5', 'c4']);
    expect(first.total).toBe(5);
    expect(first.comments[0]?.author).toEqual({ id: kai.userId, name: 'Kai' });
    expect(first.nextCursor).not.toBeNull();

    const second = (
      await get(
        `/public/blogs/b1/comments?limit=2&cursor=${encodeURIComponent(first.nextCursor ?? '')}`,
      )
    ).json<PublicCommentsResponse>();
    expect(second.comments.map((c) => c.id)).toEqual(['c3', 'c2']);
    const third = (
      await get(
        `/public/blogs/b1/comments?limit=2&cursor=${encodeURIComponent(second.nextCursor ?? '')}`,
      )
    ).json<PublicCommentsResponse>();
    expect(third.comments.map((c) => c.id)).toEqual(['c1']);
    expect(third.nextCursor).toBeNull();
  });

  it('hides deleted comments and marks what the viewer may delete', async () => {
    const owner = await createTestUser(env);
    const kai = await createTestUser(env);
    const other = await createTestUser(env);
    await addBlog(env, owner.userId, 'b1', oneDay(paragraph('Hi')));
    await createDb(env.DB)
      .insert(comments)
      .values([
        { id: 'mine', blogId: 'b1', authorId: kai.userId, body: 'a', createdAt: 2 },
        { id: 'theirs', blogId: 'b1', authorId: other.userId, body: 'b', createdAt: 1 },
        {
          id: 'gone',
          blogId: 'b1',
          authorId: kai.userId,
          body: 'secret',
          createdAt: 3,
          deletedAt: 4,
        },
      ]);
    const canDelete = async (token?: string) =>
      Object.fromEntries(
        (await get('/public/blogs/b1/comments', token ? bearer(token) : {}))
          .json<PublicCommentsResponse>()
          .comments.map((c) => [c.id, c.canDelete]),
      );
    expect(await canDelete()).toEqual({ mine: false, theirs: false });
    expect(await canDelete(kai.token)).toEqual({ mine: true, theirs: false });
    // The owner of the blog may delete every comment on it.
    expect(await canDelete(owner.token)).toEqual({ mine: true, theirs: true });
    const all = await get('/public/blogs/b1/comments');
    expect(all.text).not.toContain('secret');
    expect(all.json<PublicCommentsResponse>().total).toBe(2);
  });

  it('answers 404 for a blog that is not public and 400 for a bad query', async () => {
    const owner = await createTestUser(env);
    await addBlog(env, owner.userId, 'private', oneDay(paragraph('Hi')), {
      storageState: 'cloudPrivate',
    });
    await addBlog(env, owner.userId, 'b1', oneDay(paragraph('Hi')));
    expect((await get('/public/blogs/private/comments')).res.status).toBe(404);
    expect((await get('/public/blogs/missing/comments')).res.status).toBe(404);
    expect((await get('/public/blogs/b1/comments?limit=0')).res.status).toBe(400);
    expect((await get('/public/blogs/b1/comments?cursor=junk')).res.status).toBe(400);
  });
});
