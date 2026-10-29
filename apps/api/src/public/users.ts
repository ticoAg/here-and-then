import { Hono } from 'hono';

import type { AppEnv } from '../index';

// Owner: #32 (拍摄者主页). Mounted at `/public/users` by `createPublicRoutes`.
//
//   GET /public/users/:id?limit=&cursor=   -> PublicUserDto (photos paged, newest first)
//
// Use `optionalUser` (../auth/session) for `viewer`. Never send the user's e-mail.
export const publicUserRoutes = new Hono<AppEnv>();
