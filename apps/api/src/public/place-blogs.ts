import {
  isInAnyPrivacyZone,
  PLACE_ROUTES_MAX,
  type BlogTripSummary,
  type LatLng,
  type PlaceProvider,
  type PublicRouteRefDto,
} from '@hereandthen/core';
import { and, desc, asc, eq, inArray, isNull, sql } from 'drizzle-orm';

import { blogStops, blogs, cloudPhotos, user, type Db } from '../db';
import { loadZonesByOwner, publicFieldsOf } from './visibility';

// 「经过这里的路线」: the public blogs whose route has a stop at this place (docs/tech-stack.md
// 7.4). `blog_stops` only has rows for public blogs and is a prefilter; the blog row is checked
// again here (`cloudPublic`, not deleted) and so are the author's privacy zones and the cover.

const IN_CHUNK = 90;
const DAY_MS = 86_400_000;

/**
 * Days a trip spans: its local calendar days from start to end when the summary has a time range
 * (`offsetMin` turns the instants into the trip's own days), else the highest day of its public
 * stops, at least 1.
 */
export function tripDayCount(summary: BlogTripSummary, maxStopDay: number): number {
  const { startAt, endAt } = summary;
  if (startAt !== null && endAt !== null && endAt >= startAt) {
    const offset = (summary.offsetMin ?? 0) * 60_000;
    return Math.floor((endAt + offset) / DAY_MS) - Math.floor((startAt + offset) / DAY_MS) + 1;
  }
  return Math.max(1, maxStopDay);
}

/**
 * Public blogs with a stop at the place, newest published first, at most `PLACE_ROUTES_MAX`.
 * A blog whose author has the place inside a privacy zone is left out (the stop would not be in
 * their public route), and a cover photo that is not public right now is not sent.
 */
export async function routesThrough(
  db: Db,
  ref: { provider: PlaceProvider; providerId: string },
  position: LatLng,
): Promise<PublicRouteRefDto[]> {
  const found = await db
    .select({
      blogId: blogs.id,
      ownerId: blogs.ownerId,
      authorName: user.name,
      title: blogs.title,
      coverPhotoId: blogs.coverPhotoId,
      tripSummary: blogs.tripSummary,
      publishedAt: blogs.pubPublishedAt,
    })
    .from(blogStops)
    .innerJoin(blogs, eq(blogs.id, blogStops.blogId))
    .innerJoin(user, eq(user.id, blogs.ownerId))
    .where(
      and(
        eq(blogStops.provider, ref.provider),
        eq(blogStops.providerId, ref.providerId),
        eq(blogs.pubVisible, true),
        eq(blogs.storageState, 'cloudPublic'),
        isNull(blogs.deletedAt),
      ),
    )
    .groupBy(blogs.id)
    .orderBy(desc(blogs.pubPublishedAt), asc(blogs.id))
    // More than needed: authors with the place in a privacy zone are dropped below.
    .limit(PLACE_ROUTES_MAX * 3)
    .all();
  if (found.length === 0) return [];

  const zonesByOwner = await loadZonesByOwner(
    db,
    found.map((b) => b.ownerId),
  );
  const shown = found
    .filter((b) => !isInAnyPrivacyZone(position, zonesByOwner.get(b.ownerId) ?? []))
    .slice(0, PLACE_ROUTES_MAX);
  if (shown.length === 0) return [];

  const stopStats = new Map<string, { count: number; maxDay: number }>();
  const covers = new Set<string>();
  const coverIds = [...new Set(shown.flatMap((b) => (b.coverPhotoId ? [b.coverPhotoId] : [])))];
  const blogIds = shown.map((b) => b.blogId);
  for (let i = 0; i < blogIds.length; i += IN_CHUNK) {
    const rows = await db
      .select({
        blogId: blogStops.blogId,
        count: sql<number>`count(*)`,
        maxDay: sql<number>`max(${blogStops.day})`,
      })
      .from(blogStops)
      .where(inArray(blogStops.blogId, blogIds.slice(i, i + IN_CHUNK)))
      .groupBy(blogStops.blogId)
      .all();
    for (const r of rows) stopStats.set(r.blogId, { count: r.count, maxDay: r.maxDay });
  }
  if (coverIds.length > 0) {
    const photos = await db
      .select()
      .from(cloudPhotos)
      .where(inArray(cloudPhotos.id, coverIds.slice(0, IN_CHUNK)))
      .all();
    const zones = await loadZonesByOwner(
      db,
      photos.map((p) => p.ownerId),
    );
    for (const photo of photos) {
      if (publicFieldsOf(photo, zones.get(photo.ownerId) ?? []).visible) covers.add(photo.id);
    }
  }

  return shown.map((b) => {
    const stats = stopStats.get(b.blogId);
    return {
      blogId: b.blogId,
      title: b.title,
      author: { id: b.ownerId, name: b.authorName },
      distanceM: b.tripSummary.distanceM,
      stopCount: stats?.count ?? 0,
      dayCount: tripDayCount(b.tripSummary, stats?.maxDay ?? 1),
      coverPhotoId: b.coverPhotoId && covers.has(b.coverPhotoId) ? b.coverPhotoId : null,
    };
  });
}
