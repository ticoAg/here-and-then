import { env, exports } from 'cloudflare:workers';
import {
  COMMENT_MAX_LENGTH,
  type FavoriteResponse,
  type FavoritesResponse,
  type FollowResponse,
  type FollowsResponse,
  type PublicCommentDto,
  type PublicCommentsResponse,
} from '@hereandthen/core';
import { paragraph } from '@hereandthen/blog-schema';
import { beforeEach, describe, expect, it } from 'vitest';

import { eq } from 'drizzle-orm';

import { blogs, comments, createDb, places } from '../src/db';
import { COMMENT_RATE_LIMIT } from '../src/social/comments';
import { bearer, createTestUser } from './helpers';
import { addBlog, clearBlogs, oneDay } from './public-blogs-fixtures';

type Auth = { token: string };

async function call(
  method: string,
  path: string,
  who?: Auth,
  body?: unknown,
  extra: HeadersInit = {},
) {
  const headers: Record<string, string> = { ...(who ? bearer(who.token) : {}), ...extra };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await exports.default.fetch(
    new Request(`http://example.com${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
  const text = await res.text();
  return { res, text, json: <T>() => JSON.parse(text) as T };
}

beforeEach(async () => {
  await clearBlogs(env);
  await createDb(env.DB).delete(places);
});

describe('/social needs an account', () => {
  it('answers 401 without a session', async () => {
    for (const [method, path, body] of [
      ['POST', '/social/favorites', { kind: 'blog', target: 'b1', favorited: true }],
      ['GET', '/social/favorites', undefined],
      ['POST', '/social/follows', { userId: 'u1', following: true }],
      ['GET', '/social/follows', undefined],
      ['POST', '/social/comments', { blogId: 'b1', body: 'hi' }],
      ['DELETE', '/social/comments/c1', undefined],
    ] as const) {
      expect((await call(method, path, undefined, body)).res.status).toBe(401);
    }
  });
});

describe('favorites', () => {
  it('sets the state of a blog, idempotently, and counts every user', async () => {
    const owner = await createTestUser(env);
    const a = await createTestUser(env);
    const b = await createTestUser(env);
    await addBlog(env, owner.userId, 'b1', oneDay(paragraph('Hi')));
    const fav = (who: Auth, favorited: boolean) =>
      call('POST', '/social/favorites', who, { kind: 'blog', target: 'b1', favorited });

    const first = await fav(a, true);
    expect(first.res.status).toBe(200);
    expect(first.json<FavoriteResponse>()).toEqual({
      kind: 'blog',
      target: 'b1',
      favorited: true,
      count: 1,
    });
    // Sending it again changes nothing.
    expect((await fav(a, true)).json<FavoriteResponse>().count).toBe(1);
    expect((await fav(b, true)).json<FavoriteResponse>().count).toBe(2);
    expect((await fav(a, false)).json<FavoriteResponse>()).toMatchObject({
      favorited: false,
      count: 1,
    });
    expect((await fav(a, false)).json<FavoriteResponse>()).toMatchObject({
      favorited: false,
      count: 1,
    });
  });

  it('cannot favorite a blog that is not public, but can remove the favorite', async () => {
    const owner = await createTestUser(env);
    const a = await createTestUser(env);
    await addBlog(env, owner.userId, 'b1', oneDay(paragraph('Hi')));
    await addBlog(env, owner.userId, 'secret', oneDay(paragraph('Hi')), {
      storageState: 'cloudPrivate',
    });
    const fav = (target: string, favorited: boolean) =>
      call('POST', '/social/favorites', a, { kind: 'blog', target, favorited });
    expect((await fav('secret', true)).res.status).toBe(404);
    expect((await fav('missing', true)).res.status).toBe(404);

    expect((await fav('b1', true)).res.status).toBe(200);
    // The blog is withdrawn: the favorite can still be removed, and says nothing about the blog.
    await createDb(env.DB).update(blogs).set({ storageState: 'cloudPrivate' });
    const removed = await fav('b1', false);
    expect(removed.res.status).toBe(200);
    expect(removed.json<FavoriteResponse>()).toMatchObject({ favorited: false, count: 0 });
    const list = await call('GET', '/social/favorites', a);
    expect(list.json<FavoritesResponse>().blogs).toEqual([]);
  });

  it('favorites places by their target and lists them with the cached name', async () => {
    const a = await createTestUser(env);
    const b = await createTestUser(env);
    const place = (who: Auth, target: string, favorited: boolean) =>
      call('POST', '/social/favorites', who, { kind: 'place', target, favorited });
    expect((await place(a, 'osm:node/123', true)).json<FavoriteResponse>()).toMatchObject({
      favorited: true,
      count: 1,
    });
    expect((await place(b, 'osm:node/123', true)).json<FavoriteResponse>().count).toBe(2);
    // The same text as a blog target is a different favorite.
    await place(a, 'osm:node/9', true);

    await createDb(env.DB)
      .insert(places)
      .values({
        provider: 'osm',
        providerId: 'node/123',
        names: { en: 'Broken Bridge', 'zh-Hans': '断桥' },
        lat: 30.25,
        lng: 120.15,
        kind: 'tourism',
        updatedAt: 1,
      });
    const list = await call('GET', '/social/favorites', a, undefined, {
      'Accept-Language': 'zh-CN,zh;q=0.9',
    });
    const body = list.json<FavoritesResponse>();
    // `node/9` has no cache row yet: it is kept, and shows up once the server knows it.
    expect(body.places).toEqual([
      {
        provider: 'osm',
        providerId: 'node/123',
        name: '断桥',
        names: { en: 'Broken Bridge', 'zh-Hans': '断桥' },
        kind: 'tourism',
        lat: 30.25,
        lng: 120.15,
      },
    ]);
    expect(list.res.headers.get('Cache-Control')).toBe('private, no-store');
    expect((await place(a, 'osm:node/123', false)).json<FavoriteResponse>().count).toBe(1);
  });

  it('lists favorite blogs newest favorite first, only those still public', async () => {
    const owner = await createTestUser(env);
    const a = await createTestUser(env);
    for (const id of ['b1', 'b2', 'b3'])
      await addBlog(env, owner.userId, id, oneDay(paragraph(id)));
    for (const id of ['b2', 'b1', 'b3']) {
      await call('POST', '/social/favorites', a, { kind: 'blog', target: id, favorited: true });
      await new Promise((r) => setTimeout(r, 5));
    }
    await createDb(env.DB).update(blogs).set({ deletedAt: 9 }).where(eq(blogs.id, 'b1'));
    const list = (await call('GET', '/social/favorites', a)).json<FavoritesResponse>();
    expect(list.blogs.map((b) => b.id)).toEqual(['b3', 'b2']);
    expect(list.blogs[0]).toMatchObject({ favoriteCount: 1, author: { id: owner.userId } });
  });

  it('rejects bodies it cannot read, and custom places', async () => {
    const a = await createTestUser(env);
    for (const body of [
      null,
      {},
      { kind: 'blog', target: 'b1' },
      { kind: 'blog', target: 'a b', favorited: true },
      { kind: 'place', target: 'osm:bad', favorited: true },
      { kind: 'photo', target: 'p1', favorited: true },
    ]) {
      expect((await call('POST', '/social/favorites', a, body)).res.status).toBe(400);
    }
    const custom = await call('POST', '/social/favorites', a, {
      kind: 'place',
      target: 'custom:abc',
      favorited: true,
    });
    expect(custom.res.status).toBe(400);
  });
});

describe('follows', () => {
  it('sets the state, idempotently, and counts the followers', async () => {
    const author = await createTestUser(env, { name: 'Lin' });
    const a = await createTestUser(env);
    const b = await createTestUser(env);
    const follow = (who: Auth, following: boolean) =>
      call('POST', '/social/follows', who, { userId: author.userId, following });
    expect((await follow(a, true)).json<FollowResponse>()).toEqual({
      userId: author.userId,
      following: true,
      followerCount: 1,
    });
    expect((await follow(a, true)).json<FollowResponse>().followerCount).toBe(1);
    expect((await follow(b, true)).json<FollowResponse>().followerCount).toBe(2);
    expect((await follow(a, false)).json<FollowResponse>()).toMatchObject({
      following: false,
      followerCount: 1,
    });
    expect((await follow(a, false)).res.status).toBe(200);
  });

  it('does not let a user follow themselves or someone who does not exist', async () => {
    const a = await createTestUser(env);
    const self = await call('POST', '/social/follows', a, { userId: a.userId, following: true });
    expect(self.res.status).toBe(400);
    expect(self.json<{ error: string }>().error).toBe('cannot_follow_self');
    const missing = await call('POST', '/social/follows', a, { userId: 'nobody', following: true });
    expect(missing.res.status).toBe(404);
    expect(
      (await call('POST', '/social/follows', a, { userId: 'nobody', following: false })).res.status,
    ).toBe(200);
    expect(
      (await call('POST', '/social/follows', a, { userId: 'x y', following: true })).res.status,
    ).toBe(400);
  });

  it('lists the authors a user follows, newest first, without e-mails', async () => {
    const a = await createTestUser(env);
    const x = await createTestUser(env, { name: 'X', email: 'x.private@example.test' });
    const y = await createTestUser(env, { name: 'Y' });
    for (const u of [x, y]) {
      await call('POST', '/social/follows', a, { userId: u.userId, following: true });
      await new Promise((r) => setTimeout(r, 5));
    }
    const list = await call('GET', '/social/follows', a);
    expect(list.json<FollowsResponse>().users).toEqual([
      { id: y.userId, name: 'Y' },
      { id: x.userId, name: 'X' },
    ]);
    expect(list.text).not.toContain('x.private@example.test');
    // Someone else's list is theirs alone.
    expect((await call('GET', '/social/follows', x)).json<FollowsResponse>().users).toEqual([]);
  });
});

describe('comments', () => {
  it('adds a comment to a public blog and returns it', async () => {
    const owner = await createTestUser(env);
    const kai = await createTestUser(env, { name: 'Kai' });
    await addBlog(env, owner.userId, 'b1', oneDay(paragraph('Hi')));
    const res = await call('POST', '/social/comments', kai, {
      blogId: 'b1',
      body: '  Lovely route!  ',
    });
    expect(res.res.status).toBe(201);
    const comment = res.json<PublicCommentDto>();
    expect(comment).toMatchObject({
      blogId: 'b1',
      body: 'Lovely route!',
      author: { id: kai.userId, name: 'Kai' },
      canDelete: true,
    });
    const list = await call('GET', '/public/blogs/b1/comments');
    expect(list.json<PublicCommentsResponse>().comments.map((c) => c.id)).toEqual([comment.id]);
  });

  it('accepts exactly COMMENT_MAX_LENGTH characters and rejects more, empty and control text', async () => {
    const owner = await createTestUser(env);
    await addBlog(env, owner.userId, 'b1', oneDay(paragraph('Hi')));
    const kai = await createTestUser(env);
    const post = (body: unknown) => call('POST', '/social/comments', kai, { blogId: 'b1', body });
    expect((await post('x'.repeat(COMMENT_MAX_LENGTH))).res.status).toBe(201);
    expect((await post('x'.repeat(COMMENT_MAX_LENGTH + 1))).res.status).toBe(400);
    // Counted in characters, not UTF-16 units.
    expect((await post('😀'.repeat(COMMENT_MAX_LENGTH))).res.status).toBe(201);
    expect((await post('   ')).res.status).toBe(400);
    expect((await post('')).res.status).toBe(400);
    expect((await post('bad\u0000text')).res.status).toBe(400);
    expect((await post(42)).res.status).toBe(400);
    expect((await call('POST', '/social/comments', kai, { body: 'hi' })).res.status).toBe(400);
  });

  it('only comments on a blog that is public', async () => {
    const owner = await createTestUser(env);
    const kai = await createTestUser(env);
    await addBlog(env, owner.userId, 'private', oneDay(paragraph('Hi')), {
      storageState: 'cloudPrivate',
    });
    await addBlog(env, owner.userId, 'deleted', oneDay(paragraph('Hi')), { deletedAt: 3 });
    for (const blogId of ['private', 'deleted', 'missing']) {
      const res = await call('POST', '/social/comments', kai, { blogId, body: 'hi' });
      expect(res.res.status).toBe(404);
    }
    expect(await createDb(env.DB).select().from(comments).all()).toEqual([]);
  });

  it('limits how fast one user can comment', async () => {
    const owner = await createTestUser(env);
    const kai = await createTestUser(env);
    const lee = await createTestUser(env);
    await addBlog(env, owner.userId, 'b1', oneDay(paragraph('Hi')));
    for (let i = 0; i < COMMENT_RATE_LIMIT; i++) {
      expect(
        (await call('POST', '/social/comments', kai, { blogId: 'b1', body: `n${i}` })).res.status,
      ).toBe(201);
    }
    const blocked = await call('POST', '/social/comments', kai, { blogId: 'b1', body: 'one more' });
    expect(blocked.res.status).toBe(429);
    expect(blocked.json<{ error: string }>().error).toBe('rate_limited');
    // Another user is not affected.
    expect(
      (await call('POST', '/social/comments', lee, { blogId: 'b1', body: 'hi' })).res.status,
    ).toBe(201);
  });

  it('counts deleted comments against the rate limit', async () => {
    const owner = await createTestUser(env);
    const kai = await createTestUser(env);
    await addBlog(env, owner.userId, 'b1', oneDay(paragraph('Hi')));
    for (let i = 0; i < COMMENT_RATE_LIMIT; i++) {
      const made = await call('POST', '/social/comments', kai, { blogId: 'b1', body: `n${i}` });
      await call('DELETE', `/social/comments/${made.json<PublicCommentDto>().id}`, kai);
    }
    expect(
      (await call('POST', '/social/comments', kai, { blogId: 'b1', body: 'again' })).res.status,
    ).toBe(429);
  });

  it('lets the comment’s author and the blog’s owner delete it, nobody else', async () => {
    const owner = await createTestUser(env);
    const kai = await createTestUser(env);
    const lee = await createTestUser(env);
    await addBlog(env, owner.userId, 'b1', oneDay(paragraph('Hi')));
    const make = async () =>
      (
        await call('POST', '/social/comments', kai, { blogId: 'b1', body: 'hello' })
      ).json<PublicCommentDto>().id;

    const byAuthor = await make();
    expect((await call('DELETE', `/social/comments/${byAuthor}`, kai)).res.status).toBe(200);

    const byOwner = await make();
    expect((await call('DELETE', `/social/comments/${byOwner}`, owner)).res.status).toBe(200);

    const stranger = await make();
    const refused = await call('DELETE', `/social/comments/${stranger}`, lee);
    expect(refused.res.status).toBe(403);
    // It is still there.
    const list = await call('GET', '/public/blogs/b1/comments');
    expect(list.json<PublicCommentsResponse>().comments.map((c) => c.id)).toEqual([stranger]);

    // Deleting twice, or something that never existed, is 404.
    expect((await call('DELETE', `/social/comments/${byAuthor}`, kai)).res.status).toBe(404);
    expect((await call('DELETE', '/social/comments/nope', kai)).res.status).toBe(404);
  });

  it('lets the owner clear comments on a blog that is no longer public', async () => {
    const owner = await createTestUser(env);
    const kai = await createTestUser(env);
    await addBlog(env, owner.userId, 'b1', oneDay(paragraph('Hi')));
    const id = (
      await call('POST', '/social/comments', kai, { blogId: 'b1', body: 'hello' })
    ).json<PublicCommentDto>().id;
    await createDb(env.DB).update(blogs).set({ storageState: 'cloudPrivate' });
    expect((await call('DELETE', `/social/comments/${id}`, owner)).res.status).toBe(200);
  });

  it('keeps the comment count of the blog in step', async () => {
    const owner = await createTestUser(env);
    const kai = await createTestUser(env);
    await addBlog(env, owner.userId, 'b1', oneDay(paragraph('Hi')));
    const id = (
      await call('POST', '/social/comments', kai, { blogId: 'b1', body: 'hello' })
    ).json<PublicCommentDto>().id;
    const count = async () =>
      (await call('GET', '/public/blogs/b1')).json<{ blog: { commentCount: number } }>().blog
        .commentCount;
    expect(await count()).toBe(1);
    await call('DELETE', `/social/comments/${id}`, kai);
    expect(await count()).toBe(0);
  });
});
