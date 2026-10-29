import { Hono } from 'hono';

import type { AppEnv } from '../index';

// Owner: #32 (公开照片详情, 同机位对比). Mounted at `/public/photos` by `createPublicRoutes`, after
// the listing and the image route, so it only adds paths:
//
//   GET /public/photos/:id                       -> PublicPhotoDetailDto
//   GET /public/photos/:id/same-spot?limit=&cursor=  -> PublicSameSpotResponse
//
// Same-spot matching: `canCompareSameSpot`, `sameSpotBox`, `isSameSpot` (core `same-spot.ts`) on
// the photos' public values, never on the stored columns. A photo that is not public answers the
// same 404 as the image route.
export const publicPhotoDetailRoutes = new Hono<AppEnv>();
