import {
  BLOG_EXCERPT_MAX,
  PUBLIC_BLOG_PHOTOS_MAX,
  PUBLIC_STOPS_MAX,
  type PrivacyZone,
  type PublicBlogSummaryDto,
  type PublicPhotoDto,
  type PublicStopDto,
} from '@hereandthen/core';
import {
  collectPhotoIds,
  extractStops,
  hasPlacePage,
  plainTextExcerpt,
  toPublicDoc,
  validateDoc,
  type BlogDoc,
} from '@hereandthen/blog-schema';
import { and, count, eq, inArray, isNull } from 'drizzle-orm';
import type { BatchItem } from 'drizzle-orm/batch';

import { blogs, cloudPhotos, comments, favorites, type CloudPhotoRow, type Db } from '../db';
import { displaySize, utcDay } from './photos';
import { publicFieldsOf } from './visibility';

// The public version of a blog, built when it is served (docs/tech-stack.md 7.4, decision 6).
// The stored document is the author's: it has note ids, exact positions of notes and custom
// places, photos that may have been withdrawn since, and stops inside privacy zones. What leaves
// the server is `toPublicDoc` of that document, with the photos that are public right now and
// the owner's zones as they are now, and everything the response says about the blog (route,
// excerpt, photo count, cover) is read from that public document, never from the stored one.
//
// `blogs.pub_*` and `blog_stops` only narrow the candidates in SQL; nothing here reads them.

/** D1 allows 100 bound parameters per statement. */
export const IN_CHUNK = 90;

export type BlogRow = typeof blogs.$inferSelect;

/** A stored blog with the name of its author. */
export type BlogWithAuthor = BlogRow & { authorName: string };

/**
 * Whether a stored blog is public at all: in Cloud public storage, not deleted, and published
 * through the publish page (its options exist). Everything else answers like "no such blog".
 */
export function isPublicBlogRow(row: BlogRow): boolean {
  return (
    row.storageState === 'cloudPublic' &&
    row.deletedAt === null &&
    row.publicLocation !== null &&
    row.publicTime !== null
  );
}

/** What the response says about a blog, apart from the counts that come from other tables. */
export type PublicBlogBuild = {
  summary: Omit<PublicBlogSummaryDto, 'favoriteCount' | 'commentCount'>;
  doc: BlogDoc;
  photos: PublicPhotoDto[];
};

/** The `PublicPhotoDto` of a stored photo, or null when it is not public now. */
export function publicPhotoDto(
  row: CloudPhotoRow,
  zones: readonly PrivacyZone[],
  photographerName: string,
): PublicPhotoDto | null {
  const fields = publicFieldsOf(row, zones);
  if (!fields.visible || fields.lat === null || fields.lng === null) return null;
  const hasDevice = fields.make !== null || fields.model !== null || fields.focalLengthMm !== null;
  return {
    id: row.id,
    lat: fields.lat,
    lng: fields.lng,
    approx: fields.approx,
    headingDeg: fields.headingDeg,
    takenAt: fields.takenAt,
    takenOffsetMin: fields.takenOffsetMin,
    takenDate: fields.takenDate,
    photographer: { id: row.ownerId, name: photographerName },
    ...(hasDevice && {
      device: { make: fields.make, model: fields.model, focalLengthMm: fields.focalLengthMm },
    }),
    ...displaySize(row),
  };
}

const toStopDto = (s: ReturnType<typeof extractStops>[number]): PublicStopDto => ({
  ord: s.ord,
  day: s.day,
  provider: s.provider,
  providerId: s.providerId,
  name: s.name,
  lat: s.lat,
  lng: s.lng,
  kind: s.kind,
  onSite: s.onSite,
  hasPlacePage: hasPlacePage(s),
});

/** The trip's days as `YYYY-MM-DD` in the trip's own time zone; null for a trip without a range. */
function tripDate(at: number | null, offsetMin: number | null): string | null {
  return at === null ? null : utcDay(at + (offsetMin ?? 0) * 60_000);
}

/**
 * The photo ids a blog is served with: its cover, then the photos of its document in order,
 * distinct, at most `PUBLIC_BLOG_PHOTOS_MAX`. A valid document cites no more (`validateDoc`); the
 * cap bounds the work for one anonymous request on a document stored before that limit existed:
 * photos past it count as not public.
 */
export function servedPhotoIds(doc: BlogDoc, coverPhotoId: string | null): string[] {
  const ids = new Set<string>();
  if (coverPhotoId) ids.add(coverPhotoId);
  for (const id of collectPhotoIds(doc)) {
    if (ids.size >= PUBLIC_BLOG_PHOTOS_MAX) break;
    ids.add(id);
  }
  return [...ids];
}

/**
 * Builds the public version of one blog from its stored row, its owner's current zones and the
 * stored rows of the photos it cites. Null when the blog is not public or its document is not a
 * valid one (a row from before a schema change, say): the caller answers "not found".
 *
 * A cited photo counts only when it is the owner's own, still public now (storage state, copy,
 * privacy zones, options) and has a position: a blog cannot make someone else's photo, or a
 * photo that was withdrawn, appear.
 */
export function buildPublicBlog(
  row: BlogWithAuthor,
  zones: readonly PrivacyZone[],
  photoRows: ReadonlyMap<string, CloudPhotoRow>,
): PublicBlogBuild | null {
  if (!isPublicBlogRow(row)) return null;
  const checked = validateDoc(row.doc);
  if (!checked.ok) return null;

  const visible = new Map<string, PublicPhotoDto>();
  for (const id of servedPhotoIds(checked.doc, row.coverPhotoId)) {
    const photo = photoRows.get(id);
    if (!photo || photo.ownerId !== row.ownerId) continue;
    const dto = publicPhotoDto(photo, zones, row.authorName);
    if (dto) visible.set(id, dto);
  }

  const doc = toPublicDoc(checked.doc, {
    visiblePhotoIds: visible.keys(),
    zones,
    options: {
      // A blog stored without options is never public (see `isPublicBlogRow`); the fallback
      // is the strictest choice anyway.
      location: row.publicLocation ?? 'approx500m',
      time: row.publicTime ?? 'date',
    },
  });

  const shown = collectPhotoIds(doc).flatMap((id) => {
    const photo = visible.get(id);
    return photo ? [photo] : [];
  });
  const stops = extractStops(doc);
  const first = stops[0];
  const last = stops[stops.length - 1];
  const cover =
    row.coverPhotoId && visible.has(row.coverPhotoId) ? row.coverPhotoId : (shown[0]?.id ?? null);
  const trip = row.tripSummary;

  return {
    summary: {
      id: row.id,
      title: row.title,
      coverPhotoId: cover,
      author: { id: row.ownerId, name: row.authorName },
      publishedAt: row.publishedAt ?? row.updatedAt,
      startDate: tripDate(trip.startAt, trip.offsetMin),
      endDate: tripDate(trip.endAt, trip.offsetMin),
      dayCount: Math.max(1, doc.content.length),
      distanceM: trip.distanceM,
      // From the public route, not from the trip summary: the first or last event of a trip is
      // often home, and the public route has had the privacy zones taken out.
      originName: first?.name ?? null,
      destinationName: last?.name ?? null,
      photoCount: shown.length,
      excerpt: plainTextExcerpt(doc, BLOG_EXCERPT_MAX),
      stops: stops.slice(0, PUBLIC_STOPS_MAX).map(toStopDto),
    },
    doc,
    photos: shown,
  };
}

/**
 * The stored rows of photos by id (any owner; `buildPublicBlog` checks the owner). All the
 * `IN (...)` chunks go to D1 in one batch: one round trip, however many photos a page cites.
 */
export async function loadPhotoRows(
  db: Db,
  ids: Iterable<string>,
): Promise<Map<string, CloudPhotoRow>> {
  const unique = [...new Set(ids)];
  const out = new Map<string, CloudPhotoRow>();
  const queries: BatchItem<'sqlite'>[] = [];
  for (let i = 0; i < unique.length; i += IN_CHUNK) {
    queries.push(
      db
        .select()
        .from(cloudPhotos)
        .where(inArray(cloudPhotos.id, unique.slice(i, i + IN_CHUNK))),
    );
  }
  if (queries.length === 0) return out;
  const results = (await db.batch(
    queries as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]],
  )) as CloudPhotoRow[][];
  for (const rows of results) for (const row of rows) out.set(row.id, row);
  return out;
}

/** The ids of the photos a stored blog may cite (what `buildPublicBlog` looks up). */
export function citedPhotoIds(row: BlogRow): string[] {
  const checked = validateDoc(row.doc);
  return checked.ok ? servedPhotoIds(checked.doc, row.coverPhotoId) : [];
}

/** Favorites per blog id (blogs without any are absent). */
export async function favoriteCounts(
  db: Db,
  blogIds: readonly string[],
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for (let i = 0; i < blogIds.length; i += IN_CHUNK) {
    const rows = await db
      .select({ target: favorites.target, n: count() })
      .from(favorites)
      .where(
        and(eq(favorites.kind, 'blog'), inArray(favorites.target, blogIds.slice(i, i + IN_CHUNK))),
      )
      .groupBy(favorites.target)
      .all();
    for (const r of rows) out.set(r.target, r.n);
  }
  return out;
}

/** Comments that are not deleted, per blog id (blogs without any are absent). */
export async function commentCounts(
  db: Db,
  blogIds: readonly string[],
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for (let i = 0; i < blogIds.length; i += IN_CHUNK) {
    const rows = await db
      .select({ blogId: comments.blogId, n: count() })
      .from(comments)
      .where(
        and(inArray(comments.blogId, blogIds.slice(i, i + IN_CHUNK)), isNull(comments.deletedAt)),
      )
      .groupBy(comments.blogId)
      .all();
    for (const r of rows) out.set(r.blogId, r.n);
  }
  return out;
}
