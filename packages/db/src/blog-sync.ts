import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { SyncBlogRow } from '@hereandthen/core';
import type { SyncSqliteDb } from './db-types';
import { chunked, SQL_IN_CHUNK } from './db-types';
import { EMPTY_TRIP_SUMMARY } from './blogs';
import { blogs } from './schema';

// Small additions to the blog sync helpers of blogs.ts.

/**
 * The server keeps no content of a blog that was set back to local only (decision 13): the row it
 * sends back has an empty document and no title. A device that still has the blog must not lose
 * its text because another device took it out of the Cloud, so for such a row (`localOnly`, not
 * deleted) the content comes from the local blog; the state and the times are the server's.
 * Rows that are not of this kind, and rows of blogs this device does not have, are returned as
 * they are. Call it before `applyRemoteBlogs`.
 */
export function keepLocalBlogContent(
  db: SyncSqliteDb,
  ownerId: string,
  rows: readonly SyncBlogRow[],
): SyncBlogRow[] {
  const markers = rows.filter((r) => r.storageState === 'localOnly' && r.deletedAt === null);
  if (markers.length === 0) return [...rows];
  const local = new Map<string, typeof blogs.$inferSelect>();
  for (const ids of chunked(
    markers.map((r) => r.id),
    SQL_IN_CHUNK,
  )) {
    for (const row of db
      .select()
      .from(blogs)
      .where(and(eq(blogs.ownerId, ownerId), isNull(blogs.deletedAt), inArray(blogs.id, ids)))
      .all()) {
      local.set(row.id, row);
    }
  }
  return rows.map((remote) => {
    const mine = local.get(remote.id);
    if (!mine || remote.storageState !== 'localOnly' || remote.deletedAt !== null) return remote;
    return {
      ...remote,
      title: mine.title,
      coverPhotoId: mine.coverPhotoId,
      tripSummary: mine.tripSummary ?? EMPTY_TRIP_SUMMARY,
      doc: mine.doc,
      generatedAt: mine.generatedAt,
    };
  });
}

/**
 * A blog row as it is pushed: a blog that is local only or deleted goes without its content, so
 * editing a blog that left the Cloud never sends its text again. The server keeps just the marker.
 */
export function blankLeavingBlog(row: SyncBlogRow): SyncBlogRow {
  if (row.storageState !== 'localOnly' && row.deletedAt === null) return row;
  return {
    ...row,
    title: '',
    coverPhotoId: null,
    tripSummary: EMPTY_TRIP_SUMMARY,
    doc: { type: 'doc', content: [] },
    generatedAt: null,
  };
}
