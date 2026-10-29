import {
  collectPhotoIds,
  extractStops,
  plainTextExcerpt,
  toPublicDoc,
  validateDoc,
  type BlogDoc,
} from '@hereandthen/blog-schema';
import {
  BLOG_EXCERPT_MAX,
  PAGE_DEFAULT_LIMIT,
  PUBLIC_STOPS_MAX,
  publicTime,
  type PublicBlogSummaryDto,
  type PublicStopDto,
} from '@hereandthen/core';
import { and, desc, asc, eq, inArray, isNull, sql } from 'drizzle-orm';

import { blogs, cloudPhotos, comments, favorites, user, type BlogRow, type Db } from '../db';
import { photoColumns, toPublicPhotos } from './photo-detail-dto';
import { loadZonesByOwner } from './visibility';

// The blogs of a photographer (the 游记 tab of screen 24) and the blogs that show a photo (the
// photo detail). They are built the way a public blog is served (docs/tech-stack.md 7.4,
// decisions 5 and 6): the stored document goes through `validateDoc`, then `toPublicDoc` with the
// photos of the author that are public right now and the author's zones as they are now, and the
// summary is read from that public document. The `pub_*` columns of `blogs` only find candidates.

/** D1 allows 100 bound parameters per statement. */
const IN_CHUNK = 90;

/** A blog the world may see: public, not deleted, and its publish page was confirmed. */
export function isBlogPublic(row: BlogRow): boolean {
  return (
    row.storageState === 'cloudPublic' &&
    row.deletedAt === null &&
    row.publicLocation !== null &&
    row.publicTime !== null
  );
}

/** Which of the ids are photos of `ownerId` that are public right now. */
async function visiblePhotoIds(
  db: Db,
  ownerId: string,
  ids: readonly string[],
): Promise<Set<string>> {
  const visible = new Set<string>();
  for (let i = 0; i < ids.length; i += IN_CHUNK) {
    const rows = await db
      .select(photoColumns)
      .from(cloudPhotos)
      .innerJoin(user, eq(user.id, cloudPhotos.ownerId))
      .where(
        and(
          eq(cloudPhotos.ownerId, ownerId),
          eq(cloudPhotos.pubVisible, true),
          inArray(cloudPhotos.id, ids.slice(i, i + IN_CHUNK)),
        ),
      )
      .all();
    for (const photo of await toPublicPhotos(db, rows)) visible.add(photo.dto.id);
  }
  return visible;
}

type Built = { row: BlogRow; doc: BlogDoc; publicDoc: BlogDoc };

/** The public documents of blogs that all belong to `ownerId`; blogs with an invalid document are left out. */
async function buildPublicDocs(
  db: Db,
  ownerId: string,
  rows: readonly BlogRow[],
): Promise<Built[]> {
  const parsed: { row: BlogRow; doc: BlogDoc }[] = [];
  for (const row of rows) {
    if (!isBlogPublic(row)) continue;
    const result = validateDoc(row.doc);
    if (result.ok) parsed.push({ row, doc: result.doc });
  }
  if (parsed.length === 0) return [];
  const ids = new Set<string>();
  for (const { row, doc } of parsed) {
    for (const id of collectPhotoIds(doc)) ids.add(id);
    if (row.coverPhotoId) ids.add(row.coverPhotoId);
  }
  const [visible, zones] = await Promise.all([
    visiblePhotoIds(db, ownerId, [...ids]),
    loadZonesByOwner(db, [ownerId]),
  ]);
  return parsed.map(({ row, doc }) => ({
    row,
    doc,
    publicDoc: toPublicDoc(doc, {
      visiblePhotoIds: visible,
      zones: zones.get(ownerId) ?? [],
      options: {
        // Both are set on a confirmed blog (`isBlogPublic`).
        location: row.publicLocation ?? 'approx500m',
        time: row.publicTime ?? 'date',
      },
    }),
  }));
}

async function countsByBlog(db: Db, ids: readonly string[]) {
  const favoriteCounts = new Map<string, number>();
  const commentCounts = new Map<string, number>();
  for (let i = 0; i < ids.length; i += IN_CHUNK) {
    const chunk = ids.slice(i, i + IN_CHUNK);
    const [fav, com] = await Promise.all([
      db
        .select({ id: favorites.target, n: sql<number>`count(*)` })
        .from(favorites)
        .where(and(eq(favorites.kind, 'blog'), inArray(favorites.target, chunk)))
        .groupBy(favorites.target)
        .all(),
      db
        .select({ id: comments.blogId, n: sql<number>`count(*)` })
        .from(comments)
        .where(and(inArray(comments.blogId, chunk), isNull(comments.deletedAt)))
        .groupBy(comments.blogId)
        .all(),
    ]);
    for (const r of fav) favoriteCounts.set(r.id, r.n);
    for (const r of com) commentCounts.set(r.id, r.n);
  }
  return { favoriteCounts, commentCounts };
}

function toStop(stop: ReturnType<typeof extractStops>[number]): PublicStopDto {
  return {
    ord: stop.ord,
    day: stop.day,
    provider: stop.provider,
    providerId: stop.providerId,
    name: stop.name,
    lat: stop.lat,
    lng: stop.lng,
    kind: stop.kind,
    onSite: stop.onSite,
    hasPlacePage: stop.provider === 'osm',
  };
}

/**
 * Summaries of the public blogs among `rows`, in their order. All rows belong to the author
 * `author`. A blog that is not public after all (deleted since, never confirmed) or whose stored
 * document is invalid is left out; `dropped` says how many.
 */
export async function summarizeAuthorBlogs(
  db: Db,
  author: { id: string; name: string },
  rows: readonly BlogRow[],
): Promise<{ blogs: PublicBlogSummaryDto[]; dropped: number }> {
  const built = await buildPublicDocs(db, author.id, rows);
  const { favoriteCounts, commentCounts } = await countsByBlog(
    db,
    built.map((b) => b.row.id),
  );
  const out = built.map(({ row, publicDoc }): PublicBlogSummaryDto => {
    const photoIds = collectPhotoIds(publicDoc);
    const cover =
      row.coverPhotoId !== null && photoIds.includes(row.coverPhotoId)
        ? row.coverPhotoId
        : (photoIds[0] ?? null);
    const trip = row.tripSummary;
    const day = (at: number | null) =>
      at === null ? null : publicTime(at, trip.offsetMin, 'date').date;
    return {
      id: row.id,
      title: row.title,
      coverPhotoId: cover,
      author: { id: author.id, name: author.name },
      publishedAt: row.publishedAt ?? row.pubPublishedAt ?? 0,
      startDate: day(trip.startAt),
      endDate: day(trip.endAt),
      dayCount: publicDoc.content.length,
      distanceM: trip.distanceM,
      originName: trip.originName,
      destinationName: trip.destinationName,
      photoCount: photoIds.length,
      excerpt: plainTextExcerpt(publicDoc, BLOG_EXCERPT_MAX),
      stops: extractStops(publicDoc).slice(0, PUBLIC_STOPS_MAX).map(toStop),
      favoriteCount: favoriteCounts.get(row.id) ?? 0,
      commentCount: commentCounts.get(row.id) ?? 0,
    };
  });
  return { blogs: out, dropped: rows.length - built.length };
}

/** The author's newest public blogs (the prefilter), `limit` at most, and how many blogs they have. */
export async function authorBlogRows(
  db: Db,
  authorId: string,
  limit = PAGE_DEFAULT_LIMIT,
): Promise<{ rows: BlogRow[]; total: number }> {
  const where = and(
    eq(blogs.ownerId, authorId),
    eq(blogs.pubVisible, true),
    isNull(blogs.deletedAt),
  );
  const [rows, count] = await Promise.all([
    db
      .select()
      .from(blogs)
      .where(where)
      .orderBy(desc(blogs.pubPublishedAt), asc(blogs.id))
      .limit(limit)
      .all(),
    db
      .select({ n: sql<number>`count(*)` })
      .from(blogs)
      .where(where)
      .get(),
  ]);
  return { rows, total: count?.n ?? 0 };
}

/**
 * Public blogs of the photo's owner that show the photo, newest first. A blog can only cite its
 * author's own photos in public: `buildPublicDocs` keeps the photos of the author, so another
 * user's blog never shows this photo. The text search narrows the candidates; the parsed
 * document decides.
 */
export async function blogsShowingPhoto(
  db: Db,
  ownerId: string,
  photoId: string,
  limit = PAGE_DEFAULT_LIMIT,
): Promise<{ id: string; title: string }[]> {
  const candidates = await db
    .select()
    .from(blogs)
    .where(
      and(
        eq(blogs.ownerId, ownerId),
        eq(blogs.pubVisible, true),
        isNull(blogs.deletedAt),
        sql`instr(${blogs.doc}, ${photoId}) > 0`,
      ),
    )
    .orderBy(desc(blogs.pubPublishedAt), asc(blogs.id))
    .limit(PAGE_DEFAULT_LIMIT * 2)
    .all();
  const built = await buildPublicDocs(db, ownerId, candidates);
  return built
    .filter((b) => collectPhotoIds(b.publicDoc).includes(photoId))
    .slice(0, limit)
    .map((b) => ({ id: b.row.id, title: b.row.title }));
}
