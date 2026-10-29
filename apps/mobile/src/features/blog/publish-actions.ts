import { blogPhotoIds } from '@hereandthen/blog-schema';
import {
  previewPublish,
  publishOutcome,
  type PublicOptions,
  type PublishOutcome,
} from '@hereandthen/core';
import {
  blogByIdQuery,
  changeOwnStorage,
  listPrivacyZonesQuery,
  narrowOwnPublicPhotos,
  setBlogStorageQuery,
  toPrivacyZone,
} from '@hereandthen/db';

import { db } from '@/db';
import { getAccount, requestSignIn } from '@/features/account/account-store';
import { loadNamedZones, loadPublishSelection } from '@/features/publish/publish-data';
import { useSettings } from '@/features/sources/settings-store';

import { openBlog } from './blog-data';

// Publishing a blog (docs/tech-stack.md 7.4, decisions 1 and 6): the blog's photos are published
// through `changeStorage` like any photos (the choices of the publish page, privacy zones skip
// photos), and the blog itself goes to Cloud public with the same choices. The sync engine
// pushes both; the Worker builds the public version when it serves the blog.
//
// A photo of the blog that is public already is `unchanged` for the planner, so the choices of
// this page would never reach it. They do reach it where they narrow what it shows (a more
// private choice per field, `narrowOwnPublicPhotos`), never where they would widen it.

export type PublishBlogResult =
  | {
      ok: true;
      /** What happened to the photos. */
      photos: PublishOutcome;
      /** Photos of another account on this phone, left as they were. */
      otherAccount: number;
      /** Photos that were public already and now use stricter settings of this blog. */
      stricter: number;
    }
  | { ok: false; reason: 'signIn' | 'otherAccount' | 'missing' };

/** The signed-in user may change this blog (it has no owner yet, or is theirs). */
function mayChange(ownerId: string | null, userId: string): boolean {
  return ownerId === null || ownerId === userId;
}

/**
 * 发布游记: asks for the account, publishes the photos of the blog with `options`, and makes the
 * blog Cloud public with the same choices, in one transaction. Backing out of the sign-in changes
 * nothing.
 */
export async function publishBlog(
  blogId: string,
  options: PublicOptions,
): Promise<PublishBlogResult> {
  if (!(await requestSignIn('publish'))) return { ok: false, reason: 'signIn' };
  const userId = getAccount().user?.userId;
  const opened = openBlog(blogId);
  if (!userId || !opened.ok) return { ok: false, reason: 'missing' };
  const { row, doc } = opened.blog;
  if (!mayChange(row.ownerId, userId)) return { ok: false, reason: 'otherAccount' };

  const ids = blogPhotoIds(doc, row.coverPhotoId);
  const { cloudReplicaQuality } = useSettings.getState();
  const now = Date.now();
  const result = db.transaction((tx) => {
    const changed = changeOwnStorage(tx, {
      ids,
      target: 'cloudPublic',
      zones: listPrivacyZonesQuery(tx).all().map(toPrivacyZone),
      publicOptions: options,
      replicaQuality: cloudReplicaQuality,
      now,
      ownerId: userId,
    });
    const stricter = narrowOwnPublicPhotos(tx, { ids, options, ownerId: userId, now });
    setBlogStorageQuery(tx, { id: blogId, storageState: 'cloudPublic', options, now }).run();
    return { ...changed, stricter };
  });
  return {
    ok: true,
    photos: publishOutcome(result.plan.summary),
    otherAccount: result.foreign,
    stricter: result.stricter,
  };
}

/**
 * 仅保存到 Cloud（私人）: the blog goes to Cloud private. The photos stay as they are, so the
 * pictures of the blog are not on the Cloud unless the user put them there.
 */
export async function saveBlogPrivate(
  blogId: string,
): Promise<'saved' | 'signIn' | 'otherAccount' | 'missing'> {
  if (!(await requestSignIn('cloudStorage'))) return 'signIn';
  const userId = getAccount().user?.userId;
  const opened = openBlog(blogId);
  if (!userId || !opened.ok) return 'missing';
  if (!mayChange(opened.blog.row.ownerId, userId)) return 'otherAccount';
  db.transaction((tx) => {
    setBlogStorageQuery(tx, { id: blogId, storageState: 'cloudPrivate', now: Date.now() }).run();
  });
  return 'saved';
}

/**
 * 撤回公开: the blog is private again; its photos keep their own state. Only the account the blog
 * belongs to may do it (the sync engine pushes a blog of another account on this phone never, so
 * the withdrawal would not reach the server).
 */
export function unpublishBlog(blogId: string): 'withdrawn' | 'otherAccount' | 'missing' {
  const row = blogByIdQuery(db, blogId).all()[0];
  if (!row) return 'missing';
  const userId = getAccount().user?.userId;
  if (row.ownerId !== null && row.ownerId !== userId) return 'otherAccount';
  db.transaction((tx) => {
    setBlogStorageQuery(tx, { id: blogId, storageState: 'cloudPrivate', now: Date.now() }).run();
  });
  return 'withdrawn';
}

/**
 * For a public blog: how many of the photos its document shows are not public yet and could be
 * (they have a position and are outside the privacy zones). Photos added after publishing are
 * not shown on the public blog until the blog is published again. 0 for a blog that is not public.
 */
export function unpublishedPhotoCount(blogId: string, photoIds: readonly string[]): number {
  const row = blogByIdQuery(db, blogId).all()[0];
  if (!row || row.storageState !== 'cloudPublic' || photoIds.length === 0) return 0;
  const selection = loadPublishSelection(photoIds);
  const located = selection.photos.filter((p) => p.point !== null);
  return previewPublish({
    photos: located,
    zones: loadNamedZones(),
    newReplicaQuality: useSettings.getState().cloudReplicaQuality,
  }).publishable;
}
