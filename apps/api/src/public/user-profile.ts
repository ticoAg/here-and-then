import {
  encodePageCursor,
  PAGE_DEFAULT_LIMIT,
  PHOTO_PAGE_DEFAULT_LIMIT,
  type PageQuery,
  type PublicUserDto,
} from '@hereandthen/core';
import { and, asc, desc, eq, sql } from 'drizzle-orm';

import { cloudPhotos, follows, user, type Db } from '../db';
import { afterCursorSql, cursorT, photoColumns, toPublicPhotos } from './photo-detail-dto';
import { findOnSitePlaces } from './photo-detail-places';
import { authorBlogRows, summarizeAuthorBlogs } from './user-blogs';

// `GET /public/users/:id` (docs/tech-stack.md 7.4, screen 24 拍摄者主页). A profile is the display
// name, three counts, one page of the public photos and the first page of the public blogs. The
// e-mail address and every other column of `user` stay in the database: only `id` and `name` are
// selected. Photos and blogs are rebuilt at serve time like everywhere else on the public side.

/** The photographer, or null when no such user exists. */
export async function findPhotographer(
  db: Db,
  id: string,
): Promise<{ id: string; name: string } | null> {
  if (id === '' || id.length > 128) return null;
  return (
    (await db.select({ id: user.id, name: user.name }).from(user).where(eq(user.id, id)).get()) ??
    null
  );
}

/** Public photos of the user by the `pub_visible` prefilter. */
export async function publicPhotoCount(db: Db, ownerId: string): Promise<number> {
  const row = await db
    .select({ n: sql<number>`count(*)` })
    .from(cloudPhotos)
    .where(and(eq(cloudPhotos.ownerId, ownerId), eq(cloudPhotos.pubVisible, true)))
    .get();
  return row?.n ?? 0;
}

export async function followerCount(db: Db, userId: string): Promise<number> {
  const row = await db
    .select({ n: sql<number>`count(*)` })
    .from(follows)
    .where(eq(follows.followeeId, userId))
    .get();
  return row?.n ?? 0;
}

/** What the viewer's follow button needs; null without a login. */
export async function viewerFollowState(
  db: Db,
  viewerId: string | null,
  authorId: string,
): Promise<{ following: boolean; isSelf: boolean } | null> {
  if (viewerId === null) return null;
  if (viewerId === authorId) return { following: false, isSelf: true };
  const row = await db
    .select({ n: sql<number>`count(*)` })
    .from(follows)
    .where(and(eq(follows.followerId, viewerId), eq(follows.followeeId, authorId)))
    .get();
  return { following: (row?.n ?? 0) > 0, isSelf: false };
}

export async function loadPublicUser(
  db: Db,
  args: {
    userId: string;
    viewerId: string | null;
    page: PageQuery;
    /** Already decoded and valid. */
    cursor: { t: number; id: string } | null;
  },
): Promise<PublicUserDto | null> {
  const author = await findPhotographer(db, args.userId);
  if (!author) return null;
  const limit = args.page.limit ?? PHOTO_PAGE_DEFAULT_LIMIT;

  const rows = await db
    .select(photoColumns)
    .from(cloudPhotos)
    .innerJoin(user, eq(user.id, cloudPhotos.ownerId))
    .where(
      and(
        eq(cloudPhotos.ownerId, author.id),
        eq(cloudPhotos.pubVisible, true),
        args.cursor ? afterCursorSql(args.cursor) : undefined,
      ),
    )
    .orderBy(desc(cloudPhotos.pubTakenDate), asc(cloudPhotos.id))
    .limit(limit + 1)
    .all();
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  const nextCursor =
    rows.length > limit && last ? encodePageCursor(cursorT(last.pubTakenDate), last.id) : null;

  const photos = await toPublicPhotos(db, page);
  const [totalPhotos, followers, blogList, onSite, viewer] = await Promise.all([
    publicPhotoCount(db, author.id),
    followerCount(db, author.id),
    authorBlogRows(db, author.id, args.cursor ? 1 : PAGE_DEFAULT_LIMIT),
    findOnSitePlaces(db, photos),
    viewerFollowState(db, args.viewerId, author.id),
  ]);

  // Later pages of the photos do not repeat the blogs.
  const summarized = args.cursor ? null : await summarizeAuthorBlogs(db, author, blogList.rows);
  return {
    user: { id: author.id, name: author.name },
    counts: {
      // Rows the serve-time check dropped from this page are not counted either.
      photos: Math.max(0, totalPhotos - (page.length - photos.length)),
      blogs: Math.max(0, blogList.total - (summarized?.dropped ?? 0)),
      followers,
    },
    photos: photos.map((p) => p.dto),
    nextCursor,
    blogs: summarized?.blogs ?? [],
    onSitePhotoIds: photos.filter((p) => onSite.has(p.dto.id)).map((p) => p.dto.id),
    viewer,
  };
}
