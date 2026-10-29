import {
  acceptedLanguages,
  decodePageCursor,
  encodePageCursor,
  matchesPlaceFilter,
  parsePlaceRef,
  parsePublicPlaceQuery,
  PHOTO_PAGE_DEFAULT_LIMIT,
  pickPlaceName,
  placeHeadings,
  placeTarget,
  type PublicPlaceDto,
  type PublicPlaceQuery,
} from '@hereandthen/core';
import { and, eq, sql } from 'drizzle-orm';
import { Hono } from 'hono';

import { optionalUser } from '../auth/session';
import { createDb, favorites, type Db } from '../db';
import type { AppEnv } from '../index';
import { resolvePlace } from './place-info';
import { nearbyPlaces } from './place-nearby';
import { afterCursor, loadOnSitePhotos } from './place-photos';
import { routesThrough } from './place-blogs';

// `GET /public/places/:provider/:providerId?range=&lat=&lng=&name=&limit=&cursor=`
// (docs/tech-stack.md 7.4, decisions 2, 7, 8 and 11). Mounted at `/public/places` by
// `createPublicRoutes`; the place page of the app (21) and the Web page `/p/...` read it.
//
// - `osm` places only: a `custom` place has no page (404), like an unknown id or a malformed one.
// - The place comes from the `places` cache. A place without a row is rendered from the `lat` /
//   `lng` / `name` hints of the request (position only for this response, nothing is stored); with
//   no hint it is a 404. Without a name (no row, no hint name) `name` is the empty string.
// - Photos: on-site public photos only (`place-photos.ts`), newest first, filtered by range
//   (`matchesPlaceFilter`; date-only photos are compared by their day). There is no time-of-day
//   filter (decision 11); an old client's `slot` param is ignored.
//   Nothing but `PublicPhotoDto` leaves the server.
// - Counts, the heading distribution and the cursor are over the photos that pass the filter.
// - Everything is public data; `viewer` only says whether the signed-in user favorited the place.

export const publicPlaceRoutes = new Hono<AppEnv>();

const notFound = () => Response.json({ error: 'not_found' }, { status: 404 });

/** The page of a place. `nowMs` is "now" for the `recent30d` and `season` ranges. */
export async function getPlacePage(
  db: Db,
  args: {
    ref: { provider: 'osm'; providerId: string };
    query: PublicPlaceQuery;
    cursor: { t: number; id: string } | null;
    /** A UI language, or the tags of `Accept-Language` best first (`pickPlaceName`). */
    language: string | readonly string[];
    viewerId: string | null;
    nowMs: number;
  },
): Promise<PublicPlaceDto | null> {
  const { ref, query, language, nowMs } = args;
  const place = await resolvePlace(db, ref, query.hint);
  if (!place) return null;

  const all = await loadOnSitePhotos(db, place);
  const filter = { range: query.range };
  const passing = all.filter((p) => matchesPlaceFilter(p.filterable, place, filter, nowMs));

  const limit = query.limit ?? PHOTO_PAGE_DEFAULT_LIMIT;
  const rest = afterCursor(passing, args.cursor);
  const page = rest.slice(0, limit);
  const last = page[page.length - 1];
  const nextCursor =
    rest.length > limit && last ? encodePageCursor(last.sortKey, last.dto.id) : null;

  const target = placeTarget(place.provider, place.providerId);
  const [routes, nearby, favoriteRow, mine] = await Promise.all([
    routesThrough(db, place, place),
    nearbyPlaces(db, place, language),
    db
      .select({ n: sql<number>`count(*)` })
      .from(favorites)
      .where(and(eq(favorites.kind, 'place'), eq(favorites.target, target)))
      .get(),
    args.viewerId
      ? db
          .select({ n: sql<number>`count(*)` })
          .from(favorites)
          .where(
            and(
              eq(favorites.kind, 'place'),
              eq(favorites.target, target),
              eq(favorites.userId, args.viewerId),
            ),
          )
          .get()
      : null,
  ]);

  return {
    place: {
      provider: place.provider,
      providerId: place.providerId,
      name: pickPlaceName(place.names, language, place.hintName ?? ''),
      names: place.names,
      kind: place.kind,
      lat: place.lat,
      lng: place.lng,
      subtitle: place.subtitle,
    },
    filter,
    counts: {
      photos: passing.length,
      photographers: new Set(passing.map((p) => p.dto.photographer.id)).size,
      allPhotos: all.length,
    },
    photos: page.map((p) => p.dto),
    nextCursor,
    headings: placeHeadings(passing.map((p) => p.dto.headingDeg)),
    routes,
    nearby,
    favoriteCount: favoriteRow?.n ?? 0,
    viewer: args.viewerId ? { favorited: (mine?.n ?? 0) > 0 } : null,
  };
}

publicPlaceRoutes.get('/:provider/:providerId', optionalUser, async (c) => {
  const ref = parsePlaceRef(c.req.param('provider'), c.req.param('providerId'));
  // A malformed reference and an unknown place answer alike; `custom` places have no page.
  if (!ref || ref.provider !== 'osm') return notFound();
  const query = parsePublicPlaceQuery(new URL(c.req.url).searchParams);
  if (!query) return c.json({ error: 'invalid_query' }, 400);
  const cursor = query.cursor === undefined ? null : decodePageCursor(query.cursor);
  if (query.cursor !== undefined && !cursor) return c.json({ error: 'invalid_query' }, 400);

  const viewer = c.get('viewer') ?? null;
  const body = await getPlacePage(createDb(c.env.DB), {
    ref: { provider: 'osm', providerId: ref.providerId },
    query,
    cursor,
    language: acceptedLanguages(c.req.header('Accept-Language')),
    viewerId: viewer?.id ?? null,
    nowMs: Date.now(),
  });
  if (!body) return notFound();
  return c.json(body, 200, {
    // A signed-in answer says whether the viewer favorited the place: not for shared caches.
    'Cache-Control': viewer ? 'private, no-cache' : 'public, max-age=30',
    Vary: 'Accept-Language, Authorization',
  });
});
