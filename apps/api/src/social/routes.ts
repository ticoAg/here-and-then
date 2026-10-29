import { Hono } from 'hono';

import { requireUser, type AuthVariables } from '../auth/session';
import type { Bindings } from '../index';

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
