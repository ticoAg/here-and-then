import { collectPhotoIds } from '@hereandthen/blog-schema';
import { PAGE_DEFAULT_LIMIT, type PublicBlogSummaryDto } from '@hereandthen/core';
import { and, count, desc, eq, isNull, sql } from 'drizzle-orm';

import { blogs, user, type Db } from '../db';
import type { BlogWithAuthor } from './blog-public';
import { buildBlogs, summarizeBlogs } from './blogs';

// The blogs of a photographer (the 游记 tab of screen 24) and the blogs that show a photo (the
// photo detail). They go through the same code as `GET /public/blogs` (`summarizeBlogs` /
// `buildBlogs`, docs/tech-stack.md 7.4, decisions 5 and 6), so a blog says the same thing in
// every list: the route, the origin and destination, the cover and the photos come from the
// public document, and the `pub_*` columns of `blogs` only find candidates.

const authorColumns = { blog: blogs, authorName: user.name };

/**
 * The author's newest public blogs (the prefilter), `limit` at most, in the order of
 * `GET /public/blogs` (newest published first, then id descending), and how many blogs they have.
 */
export async function authorBlogRows(
  db: Db,
  authorId: string,
  limit = PAGE_DEFAULT_LIMIT,
): Promise<{ rows: BlogWithAuthor[]; total: number }> {
  const where = and(
    eq(blogs.ownerId, authorId),
    eq(blogs.pubVisible, true),
    isNull(blogs.deletedAt),
  );
  const [rows, total] = await Promise.all([
    db
      .select(authorColumns)
      .from(blogs)
      .innerJoin(user, eq(user.id, blogs.ownerId))
      .where(where)
      .orderBy(desc(blogs.pubPublishedAt), desc(blogs.id))
      .limit(limit)
      .all(),
    db.select({ n: count() }).from(blogs).where(where).get(),
  ]);
  return {
    rows: rows.map((r) => ({ ...r.blog, authorName: r.authorName })),
    total: total?.n ?? 0,
  };
}

/**
 * Summaries of the public blogs among `rows`, in their order. A blog that is not public after
 * all (deleted since, never confirmed) or whose stored document is invalid is left out;
 * `dropped` says how many.
 */
export async function summarizeAuthorBlogs(
  db: Db,
  rows: readonly BlogWithAuthor[],
): Promise<{ blogs: PublicBlogSummaryDto[]; dropped: number }> {
  const summaries = await summarizeBlogs(db, rows);
  return { blogs: summaries, dropped: rows.length - summaries.length };
}

/**
 * Public blogs of the photo's owner that show the photo, newest first. A blog can only cite its
 * author's own photos in public: `buildPublicBlog` keeps the photos of the author, so another
 * user's blog never shows this photo. The text search narrows the candidates; the public
 * document decides.
 */
export async function blogsShowingPhoto(
  db: Db,
  ownerId: string,
  photoId: string,
  limit = PAGE_DEFAULT_LIMIT,
): Promise<{ id: string; title: string }[]> {
  const found = await db
    .select(authorColumns)
    .from(blogs)
    .innerJoin(user, eq(user.id, blogs.ownerId))
    .where(
      and(
        eq(blogs.ownerId, ownerId),
        eq(blogs.pubVisible, true),
        isNull(blogs.deletedAt),
        sql`instr(${blogs.doc}, ${photoId}) > 0`,
      ),
    )
    .orderBy(desc(blogs.pubPublishedAt), desc(blogs.id))
    // The text search finds the blogs that cite the photo; a few more than shown in case one
    // turns out invalid. Each candidate is built from its document, so the read stays small.
    .limit(limit + 5)
    .all();
  const candidates = found.map((r) => ({ ...r.blog, authorName: r.authorName }));
  const built = await buildBlogs(db, candidates);
  return candidates
    .flatMap((row) => {
      const b = built.get(row.id);
      return b && collectPhotoIds(b.doc).includes(photoId)
        ? [{ id: row.id, title: row.title }]
        : [];
    })
    .slice(0, limit);
}
