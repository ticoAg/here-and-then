import { parseCommentBody, parseFavoriteBody, parseFollowBody } from '@hereandthen/core';
import { Hono } from 'hono';

import { requireUser, type AuthVariables } from '../auth/session';
import { createDb } from '../db';
import type { Bindings } from '../index';
import { addComment, deleteComment } from './comments';
import { listFavorites, setFavorite } from './favorites';
import { listFollows, setFollow } from './follows';

// Owner: #30 (收藏, 关注, 评论). Mounted at `/social` by the app; every route needs a signed-in
// user (`requireUser` below, `c.get('user')`). Bodies and responses are in `@hereandthen/core`
// `public-blog-api.ts`; the comments of a blog are read through `GET /public/blogs/:id/comments`.
//
//   POST   /social/favorites      parseFavoriteBody -> FavoriteResponse (sets the state, idempotent)
//   GET    /social/favorites      -> FavoritesResponse
//   POST   /social/follows        parseFollowBody -> FollowResponse (cannot follow yourself)
//   GET    /social/follows        -> FollowsResponse
//   POST   /social/comments       parseCommentBody -> PublicCommentDto (the blog must be public)
//   DELETE /social/comments/:id   the comment's author or the blog's owner (soft delete)
export const social = new Hono<{ Bindings: Bindings; Variables: AuthVariables }>();

social.use('*', requireUser);
// Answers for one user, never shared.
social.use('*', async (c, next) => {
  await next();
  c.header('Cache-Control', 'private, no-store');
});

/** The body as JSON; null when it is missing or not JSON. */
async function jsonBody(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

social.post('/favorites', async (c) => {
  const body = parseFavoriteBody(await jsonBody(c.req.raw));
  if (!body) return c.json({ error: 'invalid_body' }, 400);
  const result = await setFavorite(createDb(c.env.DB), c.get('user').id, body, Date.now());
  return c.json(result.body, result.status);
});

social.get('/favorites', async (c) =>
  c.json(
    await listFavorites(createDb(c.env.DB), c.get('user').id, c.req.header('Accept-Language')),
  ),
);

social.post('/follows', async (c) => {
  const body = parseFollowBody(await jsonBody(c.req.raw));
  if (!body) return c.json({ error: 'invalid_body' }, 400);
  const result = await setFollow(createDb(c.env.DB), c.get('user').id, body, Date.now());
  return c.json(result.body, result.status);
});

social.get('/follows', async (c) =>
  c.json(await listFollows(createDb(c.env.DB), c.get('user').id)),
);

social.post('/comments', async (c) => {
  const body = parseCommentBody(await jsonBody(c.req.raw));
  if (!body) return c.json({ error: 'invalid_body' }, 400);
  const { id, name } = c.get('user');
  const result = await addComment(createDb(c.env.DB), { id, name }, body, Date.now());
  return c.json(result.body, result.status);
});

social.delete('/comments/:id', async (c) => {
  const result = await deleteComment(
    createDb(c.env.DB),
    c.get('user').id,
    c.req.param('id'),
    Date.now(),
  );
  return c.json(result.body, result.status);
});
