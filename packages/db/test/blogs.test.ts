import type { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PUBLIC_OPTIONS,
  parseSyncBlogRow,
  type SyncBlogDoc,
  type SyncBlogRow,
} from '@hereandthen/core';
import {
  applyRemoteBlogs,
  blogByIdQuery,
  blogCountForTripQuery,
  blogsOfTripQuery,
  blogsToPushQuery,
  claimUnownedBlogs,
  deleteBlogQuery,
  EMPTY_TRIP_SUMMARY,
  markBlogsPushed,
  setBlogStorageQuery,
  toSyncBlogRow,
  upsertBlogQuery,
} from '../src';
import { all, builder, openMigrated, run, syncDb } from './helpers';

const doc = (text = 'one'): SyncBlogDoc => ({
  type: 'doc',
  content: [{ type: 'daySection', attrs: { day: 1 }, content: [{ type: 'paragraph', text }] }],
});

function setup() {
  const db = openMigrated();
  for (const id of ['t1', 't2']) {
    db.prepare("INSERT INTO trips (id, name, status, updated_at) VALUES (?, ?, 'ended', 0)").run(
      id,
      id,
    );
  }
  return db;
}
const save = (db: DatabaseSync, patch: Partial<Parameters<typeof upsertBlogQuery>[1]> = {}) =>
  run(
    db,
    upsertBlogQuery(builder, {
      id: 'b1',
      tripId: 't1',
      doc: doc(),
      title: 'Title',
      now: 100,
      ...patch,
    }),
  );
const row = (db: DatabaseSync, id = 'b1') =>
  db.prepare('SELECT * FROM blogs WHERE id = ?').get(id) as Record<string, unknown>;

describe('blogs table', () => {
  it('stores a blog with its document as JSON text and defaults to local only', () => {
    const db = setup();
    save(db, { generatedAt: 90, coverPhotoId: 'p1' });
    const r = row(db);
    expect(r).toMatchObject({
      trip_id: 't1',
      title: 'Title',
      cover_photo_id: 'p1',
      generated_at: 90,
      storage_state: 'localOnly',
      public_location: null,
      published_at: null,
      cloud_synced_at: null,
      owner_id: null,
      updated_at: 100,
      deleted_at: null,
    });
    expect(JSON.parse(r.doc as string)).toEqual(doc());
    expect(JSON.parse(r.trip_summary as string)).toEqual(EMPTY_TRIP_SUMMARY);
  });

  it('needs an existing trip', () => {
    const db = setup();
    expect(() => save(db, { tripId: 'nope' })).toThrow();
  });
});

describe('reading', () => {
  it('reads one blog by id, not when deleted, and parses the JSON columns', () => {
    const db = setup();
    save(db);
    const one = blogByIdQuery(syncDb(db), 'b1').all();
    expect(one).toHaveLength(1);
    expect(one[0]?.doc).toEqual(doc());
    expect(one[0]?.tripSummary).toEqual(EMPTY_TRIP_SUMMARY);
    run(db, deleteBlogQuery(builder, { id: 'b1', now: 200 }));
    expect(blogByIdQuery(syncDb(db), 'b1').all()).toHaveLength(0);
  });

  it('lists the blogs of a trip, most recently changed first, without documents', () => {
    const db = setup();
    save(db, { id: 'b1', now: 100 });
    save(db, { id: 'b2', now: 300, title: 'Later' });
    save(db, { id: 'b3', tripId: 't2', now: 200 });
    run(db, deleteBlogQuery(builder, { id: 'b1', now: 400 }));
    save(db, { id: 'b4', now: 250 });
    const list = blogsOfTripQuery(syncDb(db), 't1').all();
    expect(list.map((b) => b.id)).toEqual(['b2', 'b4']);
    expect('doc' in (list[0] as object)).toBe(false);
    expect(list[0]?.title).toBe('Later');
    expect(blogCountForTripQuery(syncDb(db), 't1').all()[0]?.n).toBe(2);
    expect(blogCountForTripQuery(syncDb(db), 't2').all()[0]?.n).toBe(1);
  });
});

describe('upsertBlogQuery', () => {
  it('saves a new document, touches updated_at, and leaves what was not given alone', () => {
    const db = setup();
    save(db, { coverPhotoId: 'p1', generatedAt: 90 });
    run(db, setBlogStorageQuery(builder, { id: 'b1', storageState: 'cloudPrivate', now: 110 }));
    run(db, upsertBlogQuery(builder, { id: 'b1', tripId: 't1', doc: doc('two'), now: 150 }));
    expect(JSON.parse(row(db).doc as string)).toEqual(doc('two'));
    expect(row(db)).toMatchObject({
      title: 'Title',
      cover_photo_id: 'p1',
      generated_at: 90,
      storage_state: 'cloudPrivate',
      updated_at: 150,
    });
  });

  it('changes the fields it is given, including clearing the cover', () => {
    const db = setup();
    save(db, { coverPhotoId: 'p1' });
    run(
      db,
      upsertBlogQuery(builder, {
        id: 'b1',
        tripId: 't1',
        doc: doc(),
        title: 'New',
        coverPhotoId: null,
        generatedAt: 160,
        tripSummary: { ...EMPTY_TRIP_SUMMARY, originName: 'Chengdu' },
        now: 170,
      }),
    );
    expect(row(db)).toMatchObject({ title: 'New', cover_photo_id: null, generated_at: 160 });
    expect(JSON.parse(row(db).trip_summary as string).originName).toBe('Chengdu');
  });
});

describe('setBlogStorageQuery', () => {
  it('publishes with the options and stamps published_at once', () => {
    const db = setup();
    save(db);
    const publish = (now: number, options = DEFAULT_PUBLIC_OPTIONS) =>
      run(
        db,
        setBlogStorageQuery(builder, { id: 'b1', storageState: 'cloudPublic', options, now }),
      );
    publish(200, {
      ...DEFAULT_PUBLIC_OPTIONS,
      location: 'approx500m',
      time: 'minute',
      device: true,
    });
    expect(row(db)).toMatchObject({
      storage_state: 'cloudPublic',
      public_location: 'approx500m',
      public_heading: 1,
      public_time: 'minute',
      public_device: 1,
      public_size: 'long2048',
      published_at: 200,
      updated_at: 200,
    });
    // Other options while it is public: published_at stays.
    publish(300, { ...DEFAULT_PUBLIC_OPTIONS, location: 'exact' });
    expect(row(db)).toMatchObject({ public_location: 'exact', published_at: 200, updated_at: 300 });
  });

  it('keeps the options when made private, and stamps a new published_at on the next publish', () => {
    const db = setup();
    save(db);
    run(
      db,
      setBlogStorageQuery(builder, {
        id: 'b1',
        storageState: 'cloudPublic',
        options: DEFAULT_PUBLIC_OPTIONS,
        now: 200,
      }),
    );
    run(db, setBlogStorageQuery(builder, { id: 'b1', storageState: 'cloudPrivate', now: 300 }));
    expect(row(db)).toMatchObject({
      storage_state: 'cloudPrivate',
      public_location: 'exact',
      published_at: 200,
    });
    run(db, setBlogStorageQuery(builder, { id: 'b1', storageState: 'cloudPublic', now: 400 }));
    expect(row(db)).toMatchObject({ published_at: 400 });
  });
});

describe('sync', () => {
  const owner = 'u1';
  const pushList = (db: DatabaseSync, after = { updatedAt: 0, id: null as string | null }) =>
    all(db, blogsToPushQuery(builder, { ownerId: owner, after, limit: 10 })).map(
      (r) => (r as { id: string }).id,
    );

  it('claims unowned blogs, and bumps only the Cloud ones for the push', () => {
    const db = setup();
    save(db, { id: 'local', now: 100 });
    save(db, { id: 'cloud', now: 100 });
    run(db, setBlogStorageQuery(builder, { id: 'cloud', storageState: 'cloudPrivate', now: 100 }));
    expect(claimUnownedBlogs(syncDb(db), owner, 500)).toBe(2);
    expect(row(db, 'local')).toMatchObject({ owner_id: owner, updated_at: 100 });
    expect(row(db, 'cloud')).toMatchObject({ owner_id: owner, updated_at: 500 });
    expect(claimUnownedBlogs(syncDb(db), owner, 600)).toBe(0);
  });

  it("pushes the owner's Cloud blogs in (updated_at, id) order after the cursor", () => {
    const db = setup();
    for (const [id, now] of [
      ['b1', 100],
      ['b2', 100],
      ['b3', 200],
      ['local', 150],
    ] as const) {
      save(db, { id, now });
      if (id !== 'local')
        run(db, setBlogStorageQuery(builder, { id, storageState: 'cloudPrivate', now }));
    }
    db.prepare('UPDATE blogs SET owner_id = ?').run(owner);
    db.prepare("UPDATE blogs SET owner_id = 'other' WHERE id = 'b3'").run();
    expect(pushList(db)).toEqual(['b1', 'b2']);
    expect(pushList(db, { updatedAt: 100, id: 'b1' })).toEqual(['b2']);
    expect(pushList(db, { updatedAt: 100, id: null })).toEqual([]);
  });

  it('pushes a blog that was Cloud and is local only again, or deleted, once the server has seen it', () => {
    const db = setup();
    save(db, { id: 'b1', now: 100 });
    run(
      db,
      setBlogStorageQuery(builder, {
        id: 'b1',
        storageState: 'cloudPublic',
        options: DEFAULT_PUBLIC_OPTIONS,
        now: 100,
      }),
    );
    db.prepare('UPDATE blogs SET owner_id = ?').run(owner);
    expect(markBlogsPushed(syncDb(db), [{ id: 'b1', updatedAt: 100 }], 150)).toBe(1);
    run(db, setBlogStorageQuery(builder, { id: 'b1', storageState: 'localOnly', now: 200 }));
    expect(pushList(db, { updatedAt: 100, id: null })).toEqual(['b1']);
    // A blog that never was a Cloud blog stays out, also after being deleted.
    save(db, { id: 'b2', now: 300 });
    db.prepare('UPDATE blogs SET owner_id = ?').run(owner);
    run(db, deleteBlogQuery(builder, { id: 'b2', now: 310 }));
    expect(pushList(db, { updatedAt: 100, id: null })).toEqual(['b1']);
    run(db, deleteBlogQuery(builder, { id: 'b1', now: 320 }));
    expect(pushList(db, { updatedAt: 100, id: null })).toEqual(['b1']);
  });

  it('marks only the version that was pushed', () => {
    const db = setup();
    save(db, { now: 100 });
    expect(markBlogsPushed(syncDb(db), [{ id: 'b1', updatedAt: 99 }], 150)).toBe(0);
    expect(row(db).cloud_synced_at).toBeNull();
    expect(markBlogsPushed(syncDb(db), [{ id: 'b1', updatedAt: 100 }], 150)).toBe(1);
    expect(row(db).cloud_synced_at).toBe(150);
  });

  it('maps a blog to a row the Worker accepts, with nothing local in it', () => {
    const db = setup();
    save(db, { coverPhotoId: 'p1', tripSummary: { ...EMPTY_TRIP_SUMMARY, distanceM: 1200 } });
    run(
      db,
      setBlogStorageQuery(builder, {
        id: 'b1',
        storageState: 'cloudPublic',
        options: DEFAULT_PUBLIC_OPTIONS,
        now: 120,
      }),
    );
    const stored = blogByIdQuery(syncDb(db), 'b1').all()[0]!;
    const wire = toSyncBlogRow(stored);
    expect(parseSyncBlogRow(wire)).toEqual(wire);
    expect(wire).toMatchObject({
      id: 'b1',
      storageState: 'cloudPublic',
      publishedAt: 120,
      tripSummary: { distanceM: 1200 },
    });
    expect(Object.keys(wire)).not.toContain('tripId');
    expect(Object.keys(wire)).not.toContain('ownerId');
    expect(Object.keys(wire)).not.toContain('cloudSyncedAt');
  });

  describe('applyRemoteBlogs', () => {
    const remoteOf = (db: DatabaseSync, patch: Partial<SyncBlogRow>): SyncBlogRow => ({
      ...toSyncBlogRow(blogByIdQuery(syncDb(db), 'b1').all()[0]!),
      ...patch,
    });
    const owned = () => {
      const db = setup();
      save(db, { now: 100 });
      db.prepare('UPDATE blogs SET owner_id = ?').run(owner);
      return db;
    };

    it('applies a newer server row and records that the server has it', () => {
      const db = owned();
      const changed = applyRemoteBlogs(syncDb(db), owner, [
        remoteOf(db, {
          title: 'From another device',
          doc: doc('remote'),
          updatedAt: 200,
          storageState: 'cloudPublic',
        }),
      ]);
      expect(changed).toEqual(['b1']);
      expect(row(db)).toMatchObject({
        title: 'From another device',
        storage_state: 'cloudPublic',
        updated_at: 200,
        cloud_synced_at: 200,
      });
      expect(JSON.parse(row(db).doc as string)).toEqual(doc('remote'));
    });

    it('keeps a newer local row, ignores identical rows, other owners and unknown blogs', () => {
      const db = owned();
      expect(
        applyRemoteBlogs(syncDb(db), owner, [remoteOf(db, { title: 'Old', updatedAt: 50 })]),
      ).toEqual([]);
      expect(applyRemoteBlogs(syncDb(db), owner, [remoteOf(db, {})])).toEqual([]);
      expect(
        applyRemoteBlogs(syncDb(db), 'someone-else', [remoteOf(db, { updatedAt: 999 })]),
      ).toEqual([]);
      expect(
        applyRemoteBlogs(syncDb(db), owner, [remoteOf(db, { id: 'unknown', updatedAt: 999 })]),
      ).toEqual([]);
      expect(row(db)).toMatchObject({ title: 'Title', updated_at: 100 });
    });

    it('applies a deletion from the server', () => {
      const db = owned();
      applyRemoteBlogs(syncDb(db), owner, [remoteOf(db, { updatedAt: 300, deletedAt: 300 })]);
      expect(row(db).deleted_at).toBe(300);
      expect(blogByIdQuery(syncDb(db), 'b1').all()).toHaveLength(0);
    });
  });
});
