import {
  acceptedLanguages,
  parsePlaceTarget,
  pickPlaceName,
  type FavoriteBody,
  type FavoriteResponse,
  type FavoritesResponse,
  type PublicPlaceRefDto,
} from '@hereandthen/core';
import { and, count, desc, eq, inArray, sql } from 'drizzle-orm';

import { blogs, favorites, places, user, type Db } from '../db';
import { findPublicBlog, summarizeBlogs } from '../public/blogs';

// Favorites: a signed-in user's saved places and blogs (docs/tech-stack.md 7.4, decision 4).
// The target state is what is sent, so sending it twice changes nothing.

/** How many favorites of each kind `GET /social/favorites` returns, newest first. */
export const FAVORITES_LIST_MAX = 100;

/**
 * Most favorites (places and blogs together) one user can hold. A place favorite needs no cached
 * place, so without a bound one account could fill the table with garbage ids.
 */
export const FAVORITES_PER_USER_MAX = 1000;

/** Ids per `IN (...)` lookup; D1 allows 100 bound parameters per statement, and `provider` is one. */
const IN_CHUNK = 90;

type Result<T> = { status: 200; body: T } | { status: 400 | 404 | 409; body: { error: string } };

function chunks<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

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
    // One statement checks the cap and inserts, so parallel requests cannot pass it together.
    // (`WHERE` is required by SQLite to tell `ON CONFLICT` from a join clause.)
    await db.run(sql`
      INSERT INTO favorites (user_id, kind, target, created_at)
      SELECT ${userId}, ${body.kind}, ${body.target}, ${now}
      WHERE (SELECT count(*) FROM favorites WHERE user_id = ${userId}) < ${FAVORITES_PER_USER_MAX}
      ON CONFLICT DO NOTHING`);
    const stored = await db
      .select({ n: count() })
      .from(favorites)
      .where(
        and(
          eq(favorites.userId, userId),
          eq(favorites.kind, body.kind),
          eq(favorites.target, body.target),
        ),
      )
      .get();
    // Repeating a favorite that is already there stays a success at the cap.
    if ((stored?.n ?? 0) === 0) return { status: 409, body: { error: 'too_many_favorites' } };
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

  const language = acceptedLanguages(acceptLanguage);
  const cached: (typeof places.$inferSelect)[] = [];
  for (const part of chunks(
    placeRefs.map((r) => r.providerId),
    IN_CHUNK,
  )) {
    cached.push(
      ...(await db
        .select()
        .from(places)
        .where(and(eq(places.provider, 'osm'), inArray(places.providerId, part)))
        .all()),
    );
  }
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
        name: pickPlaceName(row.names, language),
        names: row.names,
        kind: row.kind,
        lat: row.lat,
        lng: row.lng,
      },
    ];
  });

  const blogRows: { blog: typeof blogs.$inferSelect; authorName: string }[] = [];
  for (const part of chunks(blogIds, IN_CHUNK)) {
    blogRows.push(
      ...(await db
        .select({ blog: blogs, authorName: user.name })
        .from(blogs)
        .innerJoin(user, eq(user.id, blogs.ownerId))
        .where(inArray(blogs.id, part))
        .all()),
    );
  }
  const order = new Map(blogIds.map((id, i) => [id, i]));
  const ordered = blogRows
    .map((r) => ({ ...r.blog, authorName: r.authorName }))
    .sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
  return { places: placeDtos, blogs: await summarizeBlogs(db, ordered) };
}
