import {
  parsePlaceTarget,
  poiDisplayName,
  resolveLanguage,
  type FavoriteBody,
  type FavoriteResponse,
  type FavoritesResponse,
  type PublicPlaceRefDto,
} from '@hereandthen/core';
import { and, count, desc, eq, inArray } from 'drizzle-orm';

import { blogs, favorites, places, user, type Db } from '../db';
import { findPublicBlog, summarizeBlogs } from '../public/blogs';

// Favorites: a signed-in user's saved places and blogs (docs/tech-stack.md 7.4, decision 4).
// The target state is what is sent, so sending it twice changes nothing.

/** How many favorites of each kind `GET /social/favorites` returns, newest first. */
export const FAVORITES_LIST_MAX = 100;

type Result<T> = { status: 200; body: T } | { status: 400 | 404; body: { error: string } };

async function countFor(db: Db, kind: 'place' | 'blog', target: string): Promise<number> {
  const row = await db
    .select({ n: count() })
    .from(favorites)
    .where(and(eq(favorites.kind, kind), eq(favorites.target, target)))
    .get();
  return row?.n ?? 0;
}

/**
 * Sets whether the user favorited a place or a blog. A blog can only be favorited while it is
 * public (404 otherwise, with no detail); removing a favorite always works, so a user can clean
 * up after a blog was withdrawn. Places are `osm` places only: a custom place has no page.
 */
export async function setFavorite(
  db: Db,
  userId: string,
  body: FavoriteBody,
  now: number,
): Promise<Result<FavoriteResponse>> {
  if (body.kind === 'place' && parsePlaceTarget(body.target)?.provider !== 'osm') {
    return { status: 400, body: { error: 'no_place_page' } };
  }
  const isPublicBlog = body.kind === 'blog' && (await findPublicBlog(db, body.target)) !== null;
  if (body.favorited) {
    if (body.kind === 'blog' && !isPublicBlog) return { status: 404, body: { error: 'not_found' } };
    await db
      .insert(favorites)
      .values({ userId, kind: body.kind, target: body.target, createdAt: now })
      .onConflictDoNothing();
  } else {
    await db
      .delete(favorites)
      .where(
        and(
          eq(favorites.userId, userId),
          eq(favorites.kind, body.kind),
          eq(favorites.target, body.target),
        ),
      );
  }
  // The count of a blog that is not public is not told to anyone: it is not public.
  const visible = body.kind === 'place' || isPublicBlog;
  return {
    status: 200,
    body: {
      kind: body.kind,
      target: body.target,
      favorited: body.favorited,
      count: visible ? await countFor(db, body.kind, body.target) : 0,
    },
  };
}

/** The user's favorites: places the server knows by name, and blogs that are still public. */
export async function listFavorites(
  db: Db,
  userId: string,
  acceptLanguage: string | undefined,
): Promise<FavoritesResponse> {
  const rows = await db
    .select({ kind: favorites.kind, target: favorites.target })
    .from(favorites)
    .where(eq(favorites.userId, userId))
    .orderBy(desc(favorites.createdAt))
    .all();
  const blogIds = rows
    .filter((r) => r.kind === 'blog')
    .map((r) => r.target)
    .slice(0, FAVORITES_LIST_MAX);
  const placeRefs = rows
    .filter((r) => r.kind === 'place')
    .flatMap((r) => {
      const ref = parsePlaceTarget(r.target);
      return ref ? [ref] : [];
    })
    .slice(0, FAVORITES_LIST_MAX);

  const language = resolveLanguage(
    (acceptLanguage ?? '').split(',').map((tag) => tag.split(';')[0] ?? ''),
  );
  const cached = placeRefs.length
    ? await db
        .select()
        .from(places)
        .where(
          and(
            eq(places.provider, 'osm'),
            inArray(
              places.providerId,
              placeRefs.map((r) => r.providerId),
            ),
          ),
        )
        .all()
    : [];
  const byId = new Map(cached.map((p) => [p.providerId, p]));
  // A place the server has never cached has no name or position to show yet; it stays in the
  // table and appears here as soon as a blog or a lookup caches it.
  const placeDtos = placeRefs.flatMap((ref): PublicPlaceRefDto[] => {
    const row = byId.get(ref.providerId);
    if (!row) return [];
    return [
      {
        provider: row.provider,
        providerId: row.providerId,
        name: poiDisplayName(row.names, language),
        names: row.names,
        kind: row.kind,
        lat: row.lat,
        lng: row.lng,
      },
    ];
  });

  const blogRows = blogIds.length
    ? await db
        .select({ blog: blogs, authorName: user.name })
        .from(blogs)
        .innerJoin(user, eq(user.id, blogs.ownerId))
        .where(inArray(blogs.id, blogIds))
        .all()
    : [];
  const order = new Map(blogIds.map((id, i) => [id, i]));
  const ordered = blogRows
    .map((r) => ({ ...r.blog, authorName: r.authorName }))
    .sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
  return { places: placeDtos, blogs: await summarizeBlogs(db, ordered) };
}
