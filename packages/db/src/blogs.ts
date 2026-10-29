import { and, asc, desc, eq, gt, isNull, ne, or, sql } from 'drizzle-orm';
import {
  lwwWinner,
  type BlogTripSummary,
  type PublicOptions,
  type SyncBlogDoc,
  type SyncBlogRow,
} from '@hereandthen/core';
import type { SyncSqliteDb } from './db-types';
import { blogs, type BlogRow, type NewBlog, type StorageState } from './schema';

// Blogs (游记, M4): the local queries the blog editor and the trip pages run, and the mappers and
// sync helpers the sync engine uses (docs/tech-stack.md 7.4). As in trip-writes.ts, functions
// ending in `Query` return a drizzle statement for the caller to run (inside its transaction);
// the others execute statements themselves and must be called inside one.

const b = blogs;

/** What a trip's blog list shows: everything but the document, which can be large. */
export type BlogListRow = Omit<BlogRow, 'doc'>;

const listColumns = {
  id: b.id,
  tripId: b.tripId,
  title: b.title,
  coverPhotoId: b.coverPhotoId,
  tripSummary: b.tripSummary,
  generatedAt: b.generatedAt,
  storageState: b.storageState,
  publicLocation: b.publicLocation,
  publicHeading: b.publicHeading,
  publicTime: b.publicTime,
  publicDevice: b.publicDevice,
  publicSize: b.publicSize,
  publishedAt: b.publishedAt,
  cloudSyncedAt: b.cloudSyncedAt,
  ownerId: b.ownerId,
  updatedAt: b.updatedAt,
  deletedAt: b.deletedAt,
};

/** One blog with its document, or no row. */
export function blogByIdQuery(db: SyncSqliteDb, id: string) {
  return db
    .select()
    .from(b)
    .where(and(isNull(b.deletedAt), eq(b.id, id)));
}

/** The blogs of a trip without their documents, the most recently changed first. */
export function blogsOfTripQuery(db: SyncSqliteDb, tripId: string) {
  return db
    .select(listColumns)
    .from(b)
    .where(and(isNull(b.deletedAt), eq(b.tripId, tripId)))
    .orderBy(desc(b.updatedAt), desc(b.id));
}

/** Plain facts of a blog's trip when nothing is known (a blog written from scratch). */
export const EMPTY_TRIP_SUMMARY: BlogTripSummary = {
  startAt: null,
  endAt: null,
  offsetMin: null,
  distanceM: null,
  originName: null,
  destinationName: null,
};

export type BlogInput = {
  id: string;
  tripId: string;
  doc: SyncBlogDoc;
  title?: string;
  coverPhotoId?: string | null;
  tripSummary?: BlogTripSummary;
  generatedAt?: number | null;
  now: number;
};

/**
 * Creates a blog, or saves a new document (and the other fields given) of an existing one. The
 * storage state and the public choices are never touched here: use `setBlogStorageQuery`.
 * `updated_at` is set, so the blog is pushed again.
 */
export function upsertBlogQuery(db: SyncSqliteDb, input: BlogInput) {
  const values: NewBlog = {
    id: input.id,
    tripId: input.tripId,
    doc: input.doc,
    title: input.title ?? '',
    coverPhotoId: input.coverPhotoId ?? null,
    tripSummary: input.tripSummary ?? EMPTY_TRIP_SUMMARY,
    generatedAt: input.generatedAt ?? null,
    updatedAt: input.now,
  };
  return db
    .insert(b)
    .values(values)
    .onConflictDoUpdate({
      target: b.id,
      set: {
        doc: input.doc,
        ...(input.title !== undefined && { title: input.title }),
        ...(input.coverPhotoId !== undefined && { coverPhotoId: input.coverPhotoId }),
        ...(input.tripSummary !== undefined && { tripSummary: input.tripSummary }),
        ...(input.generatedAt !== undefined && { generatedAt: input.generatedAt }),
        updatedAt: input.now,
      },
    });
}

/**
 * Sets the storage state of a blog. Going to `cloudPublic` with `options` stores the publish
 * page's choices; `published_at` is set when the blog was not public before and kept when a
 * public blog gets other options. Going private or local keeps the stored choices (like photos).
 */
export function setBlogStorageQuery(
  db: SyncSqliteDb,
  args: { id: string; storageState: StorageState; options?: PublicOptions; now: number },
) {
  const o = args.options;
  return db
    .update(b)
    .set({
      storageState: args.storageState,
      ...(o && {
        publicLocation: o.location,
        publicHeading: o.heading,
        publicTime: o.time,
        publicDevice: o.device,
        publicSize: o.size,
      }),
      ...(args.storageState === 'cloudPublic' && {
        publishedAt: sql`CASE WHEN ${b.storageState} <> 'cloudPublic' THEN ${args.now} ELSE ${b.publishedAt} END`,
      }),
      updatedAt: args.now,
    })
    .where(and(isNull(b.deletedAt), eq(b.id, args.id)));
}

/** Soft delete; a blog that was synced is pushed once more so the server drops it. */
export function deleteBlogQuery(db: SyncSqliteDb, args: { id: string; now: number }) {
  return db
    .update(b)
    .set({ deletedAt: args.now, updatedAt: args.now })
    .where(and(isNull(b.deletedAt), eq(b.id, args.id)));
}

// ---- sync ----------------------------------------------------------------------------------------

export function toSyncBlogRow(r: BlogRow): SyncBlogRow {
  return {
    id: r.id,
    title: r.title,
    coverPhotoId: r.coverPhotoId,
    tripSummary: r.tripSummary ?? EMPTY_TRIP_SUMMARY,
    doc: r.doc,
    generatedAt: r.generatedAt,
    storageState: r.storageState,
    publicLocation: r.publicLocation,
    publicHeading: r.publicHeading,
    publicTime: r.publicTime,
    publicDevice: r.publicDevice,
    publicSize: r.publicSize,
    publishedAt: r.publishedAt,
    updatedAt: r.updatedAt,
    deletedAt: r.deletedAt,
  };
}

/** Position in the push order `(updated_at, id)`; the same cursor as the photos' (`PushCursor`). */
type BlogPushCursor = { updatedAt: number; id: string | null };

/**
 * The blogs to push, oldest change first: the user's Cloud blogs changed after `after`, and
 * blogs the server has seen (`cloud_synced_at`) that were set back to local only or deleted, so
 * the server hears about it. A blog that never was a Cloud blog is not sent. At most
 * `SYNC_PUSH_MAX_BLOGS` (core) per request: blog rows are large.
 */
export function blogsToPushQuery(
  db: SyncSqliteDb,
  args: { ownerId: string; after: BlogPushCursor; limit: number },
) {
  const { after } = args;
  return db
    .select()
    .from(b)
    .where(
      and(
        eq(b.ownerId, args.ownerId),
        or(ne(b.storageState, 'localOnly'), sql`${b.cloudSyncedAt} IS NOT NULL`),
        after.id === null
          ? gt(b.updatedAt, after.updatedAt)
          : or(
              gt(b.updatedAt, after.updatedAt),
              and(eq(b.updatedAt, after.updatedAt), gt(b.id, after.id)),
            ),
      ),
    )
    .orderBy(asc(b.updatedAt), asc(b.id))
    .limit(args.limit);
}

/**
 * Every unowned blog belongs to the signed-in user (decision 2 of docs/tech-stack.md 7.3 for
 * rows made before the first sign-in). Cloud blogs get `updated_at = max(updated_at, now)` so
 * the push cannot skip them. Call it inside a transaction.
 */
export function claimUnownedBlogs(db: SyncSqliteDb, ownerId: string, now: number): number {
  return db
    .update(b)
    .set({
      ownerId,
      updatedAt: sql`CASE WHEN ${b.storageState} <> 'localOnly' THEN max(${b.updatedAt}, ${now}) ELSE ${b.updatedAt} END`,
    })
    .where(isNull(b.ownerId))
    .run().changes as number;
}

/**
 * Remembers that the server accepted these blogs (`cloud_synced_at`). Only a row unchanged since
 * the pushed version is touched; `updated_at` is not bumped. Returns how many rows were marked.
 */
export function markBlogsPushed(
  db: SyncSqliteDb,
  pushed: readonly { id: string; updatedAt: number }[],
  now: number,
): number {
  let marked = 0;
  for (const p of pushed) {
    marked += db
      .update(b)
      .set({ cloudSyncedAt: now })
      .where(and(eq(b.id, p.id), eq(b.updatedAt, p.updatedAt)))
      .run().changes as number;
  }
  return marked;
}

/**
 * Applies blog rows from the server (a pull, or the server row of a stale push) to the blogs
 * this device has and the user owns, when they win over the local row (`lwwWinner`; the same
 * decision 3 as for photos: a blog this device does not have is ignored). Call it inside a
 * transaction. Returns the ids that were changed.
 */
export function applyRemoteBlogs(
  db: SyncSqliteDb,
  ownerId: string,
  rows: readonly SyncBlogRow[],
): string[] {
  const changed: string[] = [];
  for (const remote of rows) {
    const local: BlogRow | undefined = db
      .select()
      .from(b)
      .where(and(eq(b.ownerId, ownerId), eq(b.id, remote.id)))
      .all()[0];
    if (!local) continue;
    const localRow = toSyncBlogRow(local);
    if (
      JSON.stringify(localRow) === JSON.stringify(remote) ||
      lwwWinner(localRow, remote) !== 'remote'
    ) {
      continue;
    }
    db.update(b)
      .set({
        title: remote.title,
        coverPhotoId: remote.coverPhotoId,
        tripSummary: remote.tripSummary,
        doc: remote.doc,
        generatedAt: remote.generatedAt,
        storageState: remote.storageState,
        publicLocation: remote.publicLocation,
        publicHeading: remote.publicHeading,
        publicTime: remote.publicTime,
        publicDevice: remote.publicDevice,
        publicSize: remote.publicSize,
        publishedAt: remote.publishedAt,
        updatedAt: remote.updatedAt,
        deletedAt: remote.deletedAt,
        // The server has this version.
        cloudSyncedAt: local.cloudSyncedAt ?? remote.updatedAt,
      })
      .where(eq(b.id, local.id))
      .run();
    changed.push(local.id);
  }
  return changed;
}

/** How many blogs a trip has, for the trip page. */
export function blogCountForTripQuery(db: SyncSqliteDb, tripId: string) {
  return db
    .select({ n: sql<number>`count(*)` })
    .from(b)
    .where(and(isNull(b.deletedAt), eq(b.tripId, tripId)));
}
