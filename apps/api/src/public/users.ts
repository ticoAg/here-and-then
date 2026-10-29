import { decodePageCursor, parsePageQuery, PHOTO_PAGE_MAX_LIMIT } from '@hereandthen/core';
import { Hono } from 'hono';

import { optionalUser } from '../auth/session';
import { createDb } from '../db';
import type { AppEnv } from '../index';
import { loadPublicUser } from './user-profile';

// Owner: #32 (拍摄者主页). Mounted at `/public/users` by `createPublicRoutes`.
//
//   GET /public/users/:id?limit=&cursor=   -> PublicUserDto (photos paged, newest first)
//
// `viewer` comes from `optionalUser`. Never send the user's e-mail: `user-profile.ts` selects only
// the id and the display name.
//
// A user who exists but has nothing public yet (or withdrew everything) answers a valid empty
// profile (zero counts, no photos, no blogs): the empty states of the board are for them, and the
// only thing it shows is the display name. An id that belongs to nobody answers 404.
export const publicUserRoutes = new Hono<AppEnv>();

publicUserRoutes.use('*', optionalUser);

publicUserRoutes.get('/:id', async (c) => {
  const page = parsePageQuery(new URL(c.req.url).searchParams, PHOTO_PAGE_MAX_LIMIT);
  if (!page) return c.json({ error: 'invalid_query' }, 400);
  const cursor = page.cursor === undefined ? null : decodePageCursor(page.cursor);
  if (page.cursor !== undefined && !cursor) return c.json({ error: 'invalid_query' }, 400);

  const profile = await loadPublicUser(createDb(c.env.DB), {
    userId: c.req.param('id'),
    viewerId: c.get('viewer')?.id ?? null,
    page,
    cursor,
  });
  if (!profile) return c.json({ error: 'not_found' }, 404);
  // The answer depends on who asks (`viewer`), so a shared cache must not keep it.
  return c.json(profile, 200, { 'Cache-Control': 'private, no-store' });
});
