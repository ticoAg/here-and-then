import { stopsBox } from '@hereandthen/core';
import {
  blogDoc,
  daySection,
  extractStops,
  type BlogBlock,
  type BlogDoc,
} from '@hereandthen/blog-schema';

import { blogs, comments, createDb, favorites, follows, type NewBlog } from '../src/db';
import type { Bindings } from '../src/index';

type Env = Pick<Bindings, 'DB'>;

export const PUBLISHED_AT = 1_700_000_000_000;

/** A one-day document with the given blocks. */
export const oneDay = (...blocks: BlogBlock[]): BlogDoc =>
  blogDoc([daySection(1, 'Day one', blocks)]);

/**
 * Inserts a blog the way the sync would store it: the options of the publish page, and the
 * prefilter columns from the stops of the document as written (the box can be overridden with
 * `pub` to make a stale row).
 */
export async function addBlog(
  env: Env,
  ownerId: string,
  id: string,
  doc: BlogDoc,
  patch: Partial<NewBlog> = {},
  pub: Partial<NewBlog> = {},
) {
  let box: ReturnType<typeof stopsBox> = null;
  try {
    box = stopsBox(extractStops(doc));
  } catch {
    // A deliberately broken document has no stops; its box can be given with `pub`.
  }
  const row: NewBlog = {
    id,
    ownerId,
    title: `Blog ${id}`,
    coverPhotoId: null,
    tripSummary: {
      startAt: Date.UTC(2026, 9, 5, 0, 30),
      endAt: Date.UTC(2026, 9, 6, 12, 0),
      offsetMin: 480,
      distanceM: 14_200,
      originName: 'Home sweet home',
      destinationName: 'Secret cabin',
    },
    doc,
    storageState: 'cloudPublic',
    publicLocation: 'exact',
    publicHeading: true,
    publicTime: 'date',
    publicDevice: false,
    publicSize: 'long2048',
    publishedAt: PUBLISHED_AT,
    updatedAt: PUBLISHED_AT,
    deletedAt: null,
    serverSeq: 0,
    ...patch,
  };
  const visible = row.storageState === 'cloudPublic' && (row.deletedAt ?? null) === null;
  await createDb(env.DB)
    .insert(blogs)
    .values({
      ...row,
      pubVisible: visible,
      pubMinLat: box?.south ?? null,
      pubMaxLat: box?.north ?? null,
      pubMinLng: box?.west ?? null,
      pubMaxLng: box?.east ?? null,
      pubPublishedAt: row.publishedAt ?? null,
      ...pub,
    });
}

export async function clearBlogs(env: Env) {
  const db = createDb(env.DB);
  await db.delete(comments);
  await db.delete(favorites);
  await db.delete(follows);
  await db.delete(blogs);
}
