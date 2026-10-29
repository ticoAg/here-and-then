import { Hono } from 'hono';

import type { AppEnv } from '../index';

// Owner: #30 (他人的游记). Mounted at `/public/blogs` by `createPublicRoutes`; nobody else edits
// the mount, so this file is where the routes go. Shapes and parsers are in
// `@hereandthen/core` `public-blog-api.ts`; the rules in docs/tech-stack.md 7.4.
//
//   GET /public/blogs?bbox=&authorId=&limit=&cursor=   parsePublicBlogsQuery -> PublicBlogsResponse
//   GET /public/blogs/:id                              -> PublicBlogDto (404 when not public)
//   GET /public/blogs/:id/comments?limit=&cursor=      -> PublicCommentsResponse
//
// Use `optionalUser` (../auth/session) for `viewer` and `canDelete`. Build the public document at
// serve time: validateDoc(row.doc) -> toPublicDoc(doc, { visiblePhotoIds (public photos now),
// zones: owner's current zones, options from the row's public_* columns }); newest first.
export const publicBlogRoutes = new Hono<AppEnv>();
