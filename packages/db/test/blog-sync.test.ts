import { describe, expect, it } from 'vitest';
import type { SyncBlogDoc, SyncBlogRow } from '@hereandthen/core';
import {
  applyRemoteBlogs,
  blankLeavingBlog,
  blogByIdQuery,
  EMPTY_TRIP_SUMMARY,
  keepLocalBlogContent,
  setBlogStorageQuery,
  toSyncBlogRow,
  upsertBlogQuery,
} from '../src';
import { builder, openMigrated, run, syncDb } from './helpers';

const doc = (text: string): SyncBlogDoc => ({
  type: 'doc',
  content: [{ type: 'daySection', attrs: { day: 1 }, content: [{ type: 'paragraph', text }] }],
});

function setup() {
  const db = openMigrated();
  db.prepare(
    "INSERT INTO trips (id, name, status, updated_at) VALUES ('t1', 't', 'ended', 0)",
  ).run();
  run(
    db,
    upsertBlogQuery(builder, {
      id: 'b1',
      tripId: 't1',
      doc: doc('mine'),
      title: 'My title',
      coverPhotoId: 'p1',
      generatedAt: 5,
      now: 100,
    }),
  );
  db.prepare(
    "UPDATE blogs SET owner_id = 'u1', storage_state = 'cloudPrivate' WHERE id = 'b1'",
  ).run();
  return db;
}

const marker = (over: Partial<SyncBlogRow> = {}): SyncBlogRow => ({
  id: 'b1',
  title: '',
  coverPhotoId: null,
  tripSummary: EMPTY_TRIP_SUMMARY,
  doc: { type: 'doc', content: [] },
  generatedAt: null,
  storageState: 'localOnly',
  publicLocation: null,
  publicHeading: null,
  publicTime: null,
  publicDevice: null,
  publicSize: null,
  publishedAt: null,
  updatedAt: 200,
  deletedAt: null,
  ...over,
});

describe('blankLeavingBlog', () => {
  it('sends a Cloud blog as it is', () => {
    const db = setup();
    const row = toSyncBlogRow(blogByIdQuery(syncDb(db), 'b1').all()[0]!);
    expect(blankLeavingBlog(row)).toBe(row);
  });

  it('sends a local only or deleted blog without its content', () => {
    const db = setup();
    const row = toSyncBlogRow(blogByIdQuery(syncDb(db), 'b1').all()[0]!);
    for (const leaving of [
      { ...row, storageState: 'localOnly' as const },
      { ...row, deletedAt: 300 },
    ]) {
      expect(blankLeavingBlog(leaving)).toEqual({
        ...leaving,
        title: '',
        coverPhotoId: null,
        tripSummary: EMPTY_TRIP_SUMMARY,
        doc: { type: 'doc', content: [] },
        generatedAt: null,
      });
    }
  });
});

describe('keepLocalBlogContent', () => {
  it('lets the marker of a blog taken out of the Cloud keep the local content', () => {
    const db = setup();
    const kept = keepLocalBlogContent(syncDb(db), 'u1', [marker()]);
    expect(kept[0]).toMatchObject({
      title: 'My title',
      coverPhotoId: 'p1',
      generatedAt: 5,
      doc: doc('mine'),
      storageState: 'localOnly',
      updatedAt: 200,
    });
  });

  it('leaves other rows alone: Cloud rows, deletions, blogs this device does not have', () => {
    const db = setup();
    const rows = [
      marker({ storageState: 'cloudPrivate', title: 'remote', doc: doc('remote') }),
      marker({ deletedAt: 300 }),
      marker({ id: 'other' }),
    ];
    expect(keepLocalBlogContent(syncDb(db), 'u1', rows)).toEqual(rows);
    // Another account's blog is not this user's.
    expect(keepLocalBlogContent(syncDb(db), 'u2', [marker()])[0]!.title).toBe('');
  });

  it('applies the marker without losing the text, and a newer local edit still wins', () => {
    const db = setup();
    const sync = syncDb(db);
    applyRemoteBlogs(sync, 'u1', keepLocalBlogContent(sync, 'u1', [marker()]));
    const after = db.prepare("SELECT * FROM blogs WHERE id = 'b1'").get() as Record<
      string,
      unknown
    >;
    expect(after).toMatchObject({
      storage_state: 'localOnly',
      title: 'My title',
      updated_at: 200,
    });
    expect(JSON.parse(after.doc as string)).toEqual(doc('mine'));
    // An older marker does nothing.
    run(db, setBlogStorageQuery(builder, { id: 'b1', storageState: 'cloudPrivate', now: 500 }));
    applyRemoteBlogs(sync, 'u1', keepLocalBlogContent(sync, 'u1', [marker({ updatedAt: 300 })]));
    const state = db.prepare("SELECT storage_state FROM blogs WHERE id = 'b1'").get() as Record<
      string,
      unknown
    >;
    expect(state.storage_state).toBe('cloudPrivate');
  });
});
