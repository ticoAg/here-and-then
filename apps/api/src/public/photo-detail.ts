import {
  canCompareSameSpot,
  decodePageCursor,
  encodePageCursor,
  parsePageQuery,
  PHOTO_PAGE_DEFAULT_LIMIT,
  PHOTO_PAGE_MAX_LIMIT,
  type PublicPhotoDetailDto,
  type PublicSameSpotResponse,
} from '@hereandthen/core';
import { Hono } from 'hono';

import { optionalUser } from '../auth/session';
import { createDb } from '../db';
import type { AppEnv } from '../index';
import { cursorT, isAfterCursor, loadPublicPhoto } from './photo-detail-dto';
import { findOnSitePlaces, toPlaceRef } from './photo-detail-places';
import { findSameSpot } from './same-spot-query';
import { blogsShowingPhoto } from './user-blogs';
import { publicPhotoCount, viewerFollowState } from './user-profile';

// Owner: #32 (公开照片详情, 同机位对比). Mounted at `/public/photos` by `createPublicRoutes`, after
// the listing and the image route, so it only adds paths:
//
//   GET /public/photos/:id                           -> PublicPhotoDetailDto
//   GET /public/photos/:id/same-spot?limit=&cursor=  -> PublicSameSpotResponse
//
// Everything is built from the photo's public values (`computePublicFields` on the stored columns
// and the owner's zones as they are now). A photo that is not public, is in a privacy zone, was
// deleted or does not exist answers the same 404 as the image route, with no detail.
export const publicPhotoDetailRoutes = new Hono<AppEnv>();

const notFound = () => Response.json({ error: 'not_found' }, { status: 404 });

publicPhotoDetailRoutes.get('/:id', optionalUser, async (c) => {
  const db = createDb(c.env.DB);
  const photo = await loadPublicPhoto(db, c.req.param('id'));
  if (!photo) return notFound();

  const ownerId = photo.row.ownerId;
  const [onSite, matches, blogs, photographerPhotoCount, viewer] = await Promise.all([
    findOnSitePlaces(db, [photo]),
    findSameSpot(db, photo),
    blogsShowingPhoto(db, ownerId, photo.dto.id),
    publicPhotoCount(db, ownerId),
    viewerFollowState(db, c.get('viewer')?.id ?? null, ownerId),
  ]);
  const place = onSite.get(photo.dto.id);
  const body: PublicPhotoDetailDto = {
    photo: photo.dto,
    place: place ? toPlaceRef(place, c.req.header('Accept-Language')) : null,
    sameSpot: { comparable: canCompareSameSpot(photo.dto), count: matches.length },
    blogs,
    photographerPhotoCount,
    viewer,
  };
  // The answer depends on who asks (`viewer`), so a shared cache must not keep it.
  return c.json(body, 200, { 'Cache-Control': 'private, no-store' });
});

/** The same-spot list does not depend on the viewer; it may be cached briefly like the listing. */
const SAME_SPOT_CACHE_CONTROL = 'public, max-age=30';

publicPhotoDetailRoutes.get('/:id/same-spot', async (c) => {
  const page = parsePageQuery(new URL(c.req.url).searchParams, PHOTO_PAGE_MAX_LIMIT);
  if (!page) return c.json({ error: 'invalid_query' }, 400);
  const cursor = page.cursor === undefined ? null : decodePageCursor(page.cursor);
  if (page.cursor !== undefined && !cursor) return c.json({ error: 'invalid_query' }, 400);

  const db = createDb(c.env.DB);
  const base = await loadPublicPhoto(db, c.req.param('id'));
  if (!base) return notFound();

  // Empty when the base photo is not comparable (approximate position or hidden heading).
  const matches = await findSameSpot(db, base);
  const limit = page.limit ?? PHOTO_PAGE_DEFAULT_LIMIT;
  const rest = cursor
    ? matches.filter((m) => isAfterCursor({ date: m.dto.takenDate, id: m.dto.id }, cursor))
    : matches;
  const shown = rest.slice(0, limit);
  const last = shown[shown.length - 1];
  const body: PublicSameSpotResponse = {
    base: base.dto,
    photos: shown.map((m) => m.dto),
    total: matches.length,
    nextCursor:
      rest.length > shown.length && last
        ? encodePageCursor(cursorT(last.dto.takenDate), last.dto.id)
        : null,
  };
  return c.json(body, 200, { 'Cache-Control': SAME_SPOT_CACHE_CONTROL });
});
