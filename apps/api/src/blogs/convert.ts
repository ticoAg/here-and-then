import { lwwWinner, type SyncBlogDoc, type SyncBlogRow } from '@hereandthen/core';

import type { BlogRow } from '../db';

// Blog rows of D1 to and from the wire type of @hereandthen/core.

export function toSyncBlog(r: BlogRow): SyncBlogRow {
  return {
    id: r.id,
    title: r.title,
    coverPhotoId: r.coverPhotoId,
    tripSummary: r.tripSummary,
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

/** The same blog down to every field, including the document (`lwwWinner` compares canonical JSON). */
export function sameBlog(a: SyncBlogRow, b: SyncBlogRow): boolean {
  return lwwWinner(a, b) === 'remote' && lwwWinner(b, a) === 'remote';
}

/** What is left of a blog document on the server after the blog went back to local only. */
export const EMPTY_DOC: SyncBlogDoc = { type: 'doc', content: [] };

/**
 * A blog that is local only or deleted keeps no content on the server (decision 13): the row stays
 * as a marker with its id, state and times, so that the author's other devices learn about it, but
 * the title, cover, trip facts and document are gone.
 */
export function asTombstone(row: SyncBlogRow): SyncBlogRow {
  return {
    ...row,
    title: '',
    coverPhotoId: null,
    tripSummary: {
      startAt: null,
      endAt: null,
      offsetMin: null,
      distanceM: null,
      originName: null,
      destinationName: null,
    },
    doc: EMPTY_DOC,
    generatedAt: null,
  };
}

/** A row that gives the server nothing to keep (local only or deleted). */
export const isTombstone = (row: Pick<SyncBlogRow, 'storageState' | 'deletedAt'>): boolean =>
  row.storageState === 'localOnly' || row.deletedAt !== null;
