import {
  boxesIntersect,
  decodePageCursor,
  encodePageCursor,
  PAGE_DEFAULT_LIMIT,
  parsePageQuery,
  parsePublicBlogsQuery,
  stopsBox,
  type GeoBox,
  type PublicBlogDto,
  type PublicBlogSummaryDto,
  type PublicBlogsQuery,
  type PublicBlogsResponse,
  type PublicCommentDto,
  type PublicCommentsResponse,
} from '@hereandthen/core';
import { and, count, desc, eq, isNull, lt, or, sql, type SQL } from 'drizzle-orm';
import { Hono } from 'hono';

import { optionalUser } from '../auth/session';
import { blogs, comments, createDb, favorites, follows, user, type Db } from '../db';
import type { AppEnv } from '../index';
import {
  buildPublicBlog,
  citedPhotoIds,
  commentCounts,
  favoriteCounts,
  isPublicBlogRow,
  loadPhotoRows,
  type BlogWithAuthor,
  type PublicBlogBuild,
} from './blog-public';
import { loadZonesByOwner } from './visibility';

// Owner: #30 (他人的游记). Mounted at `/public/blogs` by `createPublicRoutes`.
//
//   GET /public/blogs?bbox=&authorId=&limit=&cursor=   -> PublicBlogsResponse
//   GET /public/blogs/:id                              -> PublicBlogDto (404 when not public)
//   GET /public/blogs/:id/comments?limit=&cursor=      -> PublicCommentsResponse
//
// The rules are in docs/tech-stack.md 7.4: a blog that is not public (in Cloud public storage,
// not deleted, published with its options), or does not exist, or whose author does not exist,
// answers the same 404 without any detail. The public version of the document is built when it is
// served (./blog-public.ts); the `pub_*` columns only find candidates.

/** Lists may be cached briefly; a withdrawn blog is gone from them within seconds. */
export const BLOG_LIST_CACHE_CONTROL = 'public, max-age=30';

const notFound = () => ({ error: 'not_found' }) as const;

/** The viewer-dependent answers must not be shared; anonymous ones may be cached briefly. */
function cacheHeaders(signedIn: boolean): Record<string, string> {
  return {
    'Cache-Control': signedIn ? 'private, no-store' : BLOG_LIST_CACHE_CONTROL,
    Vary: 'Authorization',
  };
}

// --- list ---------------------------------------------------------------------------------------

/** Longitude condition of a viewport against a blog's `pub_*` box; `west > east` crosses 180. */
function boxOverlap(box: GeoBox): SQL {
  const lat = and(
    sql`${blogs.pubMinLat} <= ${box.north}`,
    sql`${blogs.pubMaxLat} >= ${box.south}`,
  )!;
  const lng =
    box.west <= box.east
      ? and(sql`${blogs.pubMinLng} <= ${box.east}`, sql`${blogs.pubMaxLng} >= ${box.west}`)!
      : or(sql`${blogs.pubMaxLng} >= ${box.west}`, sql`${blogs.pubMinLng} <= ${box.east}`)!;
  return and(lat, lng)!;
}

/** The candidates of a list query: prefilter columns only. */
function candidateFilter(query: PublicBlogsQuery): SQL {
  return and(
    eq(blogs.pubVisible, true),
    query.authorId ? eq(blogs.ownerId, query.authorId) : undefined,
    query.bbox ? boxOverlap(query.bbox) : undefined,
  )!;
}

/**
 * Builds the public versions of stored blogs with the counts: the zones of the owners, the
 * photos they cite and the favorite and comment counts are each read once for the whole page.
 * Blogs that turn out not to be public (or valid) are left out of the result.
 */
export async function buildBlogs(
  db: Db,
  rows: readonly BlogWithAuthor[],
): Promise<Map<string, PublicBlogBuild & { favoriteCount: number; commentCount: number }>> {
  const live = rows.filter(isPublicBlogRow);
  const [zones, photoRows, favs, talk] = await Promise.all([
    loadZonesByOwner(
      db,
      live.map((r) => r.ownerId),
    ),
    loadPhotoRows(db, live.flatMap(citedPhotoIds)),
    favoriteCounts(
      db,
      live.map((r) => r.id),
    ),
    commentCounts(
      db,
      live.map((r) => r.id),
    ),
  ]);
  const out = new Map<string, PublicBlogBuild & { favoriteCount: number; commentCount: number }>();
  for (const row of live) {
    const built = buildPublicBlog(row, zones.get(row.ownerId) ?? [], photoRows);
    if (!built) continue;
    out.set(row.id, {
      ...built,
      favoriteCount: favs.get(row.id) ?? 0,
      commentCount: talk.get(row.id) ?? 0,
    });
  }
  return out;
}

/** The summaries of stored blogs in the given order, without those that are not public. */
export async function summarizeBlogs(
  db: Db,
  rows: readonly BlogWithAuthor[],
): Promise<PublicBlogSummaryDto[]> {
  const built = await buildBlogs(db, rows);
  return rows.flatMap((row) => {
    const b = built.get(row.id);
    return b
      ? [{ ...b.summary, favoriteCount: b.favoriteCount, commentCount: b.commentCount }]
      : [];
  });
}

const blogColumns = { blog: blogs, authorName: user.name };

/** Public blogs for a query, newest published first. */
export async function listPublicBlogs(
  db: Db,
  query: PublicBlogsQuery,
): Promise<PublicBlogsResponse | null> {
  const limit = query.limit ?? PAGE_DEFAULT_LIMIT;
  const cursor = query.cursor ? decodePageCursor(query.cursor) : null;
  if (query.cursor && !cursor) return null;

  const base = candidateFilter(query);
  const where = cursor
    ? and(
        base,
        or(
          lt(blogs.pubPublishedAt, cursor.t),
          and(eq(blogs.pubPublishedAt, cursor.t), lt(blogs.id, cursor.id)),
        ),
      )!
    : base;

  const [totals, found] = await Promise.all([
    db
      .select({ n: count() })
      .from(blogs)
      .innerJoin(user, eq(user.id, blogs.ownerId))
      .where(base)
      .get(),
    db
      .select(blogColumns)
      .from(blogs)
      .innerJoin(user, eq(user.id, blogs.ownerId))
      .where(where)
      .orderBy(desc(blogs.pubPublishedAt), desc(blogs.id))
      .limit(limit + 1)
      .all(),
  ]);
  const hasMore = found.length > limit;
  const page = found.slice(0, limit).map((r) => ({ ...r.blog, authorName: r.authorName }));
  const summaries = await summarizeBlogs(db, page);

  // The second look: the viewport is checked against the route the public document really
  // has, not the stored box, so a stale `pub_*` row cannot show a blog where it is not.
  const shown = query.bbox
    ? summaries.filter((s) => {
        const box = stopsBox(s.stops);
        return box !== null && boxesIntersect(query.bbox as GeoBox, box);
      })
    : summaries;
  const dropped = page.length - shown.length;

  const last = page[page.length - 1];
  return {
    blogs: shown,
    total: Math.max(0, (totals?.n ?? 0) - dropped),
    nextCursor: hasMore && last ? encodePageCursor(last.pubPublishedAt ?? 0, last.id) : null,
  };
}

// --- one blog -----------------------------------------------------------------------------------

/** A stored blog by id with its author's name; null when there is no such blog or author. */
export async function findBlog(db: Db, id: string): Promise<BlogWithAuthor | null> {
  const row = await db
    .select(blogColumns)
    .from(blogs)
    .innerJoin(user, eq(user.id, blogs.ownerId))
    .where(eq(blogs.id, id))
    .get();
  return row ? { ...row.blog, authorName: row.authorName } : null;
}

/** A public blog by id; null when it is not public (the same answer for every reason). */
export async function findPublicBlog(db: Db, id: string): Promise<BlogWithAuthor | null> {
  const row = await findBlog(db, id);
  return row && isPublicBlogRow(row) ? row : null;
}

export const publicBlogRoutes = new Hono<AppEnv>();
publicBlogRoutes.use('*', optionalUser);

publicBlogRoutes.get('/', async (c) => {
  const query = parsePublicBlogsQuery(new URL(c.req.url).searchParams);
  if (!query) return c.json({ error: 'invalid_query' }, 400);
  const body = await listPublicBlogs(createDb(c.env.DB), query);
  if (!body) return c.json({ error: 'invalid_query' }, 400);
  return c.json(body, 200, { 'Cache-Control': BLOG_LIST_CACHE_CONTROL });
});

publicBlogRoutes.get('/:id', async (c) => {
  const db = createDb(c.env.DB);
  const viewer = c.get('viewer') ?? null;
  const row = await findPublicBlog(db, c.req.param('id'));
  const built = row ? (await buildBlogs(db, [row])).get(row.id) : undefined;
  if (!row || !built) return c.json(notFound(), 404);

  let viewerDto: PublicBlogDto['viewer'] = null;
  if (viewer) {
    const [fav, following] = await Promise.all([
      db
        .select({ n: count() })
        .from(favorites)
        .where(
          and(
            eq(favorites.userId, viewer.id),
            eq(favorites.kind, 'blog'),
            eq(favorites.target, row.id),
          ),
        )
        .get(),
      db
        .select({ n: count() })
        .from(follows)
        .where(and(eq(follows.followerId, viewer.id), eq(follows.followeeId, row.ownerId)))
        .get(),
    ]);
    viewerDto = {
      favorited: (fav?.n ?? 0) > 0,
      following: (following?.n ?? 0) > 0,
      isAuthor: viewer.id === row.ownerId,
    };
  }
  const body: PublicBlogDto = {
    blog: {
      ...built.summary,
      favoriteCount: built.favoriteCount,
      commentCount: built.commentCount,
    },
    doc: built.doc as PublicBlogDto['doc'],
    photos: built.photos,
    viewer: viewerDto,
  };
  return c.json(body, 200, cacheHeaders(viewer !== null));
});

// --- comments -----------------------------------------------------------------------------------

/** The comment as the viewer sees it: they may delete their own, and every comment on their blog. */
export function toCommentDto(
  row: {
    id: string;
    blogId: string;
    authorId: string;
    authorName: string;
    body: string;
    createdAt: number;
  },
  viewerId: string | null,
  blogOwnerId: string,
): PublicCommentDto {
  return {
    id: row.id,
    blogId: row.blogId,
    author: { id: row.authorId, name: row.authorName },
    body: row.body,
    createdAt: row.createdAt,
    canDelete: viewerId !== null && (viewerId === row.authorId || viewerId === blogOwnerId),
  };
}

publicBlogRoutes.get('/:id/comments', async (c) => {
  const page = parsePageQuery(new URL(c.req.url).searchParams);
  if (!page) return c.json({ error: 'invalid_query' }, 400);
  const cursor = page.cursor ? decodePageCursor(page.cursor) : null;
  if (page.cursor && !cursor) return c.json({ error: 'invalid_query' }, 400);

  const db = createDb(c.env.DB);
  const viewer = c.get('viewer') ?? null;
  const blog = await findPublicBlog(db, c.req.param('id'));
  if (!blog) return c.json(notFound(), 404);

  const limit = page.limit ?? PAGE_DEFAULT_LIMIT;
  const live = and(eq(comments.blogId, blog.id), isNull(comments.deletedAt))!;
  const where = cursor
    ? and(
        live,
        or(
          lt(comments.createdAt, cursor.t),
          and(eq(comments.createdAt, cursor.t), lt(comments.id, cursor.id)),
        ),
      )!
    : live;
  const [total, found] = await Promise.all([
    db.select({ n: count() }).from(comments).where(live).get(),
    db
      .select({
        id: comments.id,
        blogId: comments.blogId,
        authorId: comments.authorId,
        authorName: user.name,
        body: comments.body,
        createdAt: comments.createdAt,
      })
      .from(comments)
      .innerJoin(user, eq(user.id, comments.authorId))
      .where(where)
      .orderBy(desc(comments.createdAt), desc(comments.id))
      .limit(limit + 1)
      .all(),
  ]);
  const rows = found.slice(0, limit);
  const last = rows[rows.length - 1];
  const body: PublicCommentsResponse = {
    comments: rows.map((r) => toCommentDto(r, viewer?.id ?? null, blog.ownerId)),
    total: total?.n ?? 0,
    nextCursor: found.length > limit && last ? encodePageCursor(last.createdAt, last.id) : null,
  };
  return c.json(body, 200, cacheHeaders(viewer !== null));
});
