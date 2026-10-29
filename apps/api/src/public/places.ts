import { Hono } from 'hono';

import type { AppEnv } from '../index';

// Owner: #29 (地点页). Mounted at `/public/places` by `createPublicRoutes`.
//
//   GET /public/places/:provider/:providerId?range=&slot=&lat=&lng=&name=&limit=&cursor=
//        parsePlaceRef + parsePublicPlaceQuery -> PublicPlaceDto (`osm` places only; `custom` has no page)
//
// On-site photos are chosen with `isOnSitePhoto` and `matchesPlaceFilter` (core `place-photos.ts`),
// routes through the place from `blog_stops` (only public blogs), nearby places from the `places`
// cache. Use `optionalUser` (../auth/session) for `viewer`. Newest first by capture time.
export const publicPlaceRoutes = new Hono<AppEnv>();
