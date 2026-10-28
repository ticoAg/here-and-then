import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import { drizzle } from 'drizzle-orm/sqlite-proxy';
import { describe, expect, it } from 'vitest';
import {
  clearPendingWithoutPositionQuery,
  insertNote,
  MAX_NOTE_PHOTOS,
  noteDetailQuery,
  notePhotosQuery,
  notePoiQuery,
  notePoiUsedQuery,
  pendingPoiNotesQuery,
  photoByMediaStoreIdQuery,
  recentPhotosQuery,
  resolvePendingNotePoiQuery,
  setNotePoiQuery,
  setNoteTripQuery,
  softDeleteNote,
  updateNoteContentQuery,
  type SyncSqliteDb,
} from '../src';
import { all, builder, openMigrated, run, seedPhoto, seedSource } from './helpers';

/** Runs statements on node:sqlite synchronously inside the proxy callback (see corrections.test). */
function executing(db: DatabaseSync) {
  return drizzle(async (sql, params, method) => {
    const stmt = db.prepare(sql);
    const args = params as SQLInputValue[];
    if (method === 'run') {
      stmt.run(...args);
      return { rows: [] };
    }
    stmt.setReturnArrays(true);
    return { rows: stmt.all(...args) as unknown as unknown[][] };
  }) as unknown as SyncSqliteDb;
}

type Row = Record<string, unknown>;
/** Runs a query on the executing driver, which maps columns to the keys of the selection. */
const mapped = (query: unknown) => query as Promise<Row[]>;
const now = 1_760_000_000_000;

const setup = () => {
  const db = openMigrated();
  seedSource(db);
  db.prepare(
    "INSERT INTO trips (id, name, status, updated_at) VALUES ('t1', 'Trip', 'active', 0)",
  ).run();
  db.prepare(
    `INSERT INTO pois (id, provider, provider_id, lat, lng, names, subtitle, updated_at)
     VALUES ('p1', 'osm', 'node/1', 29.0, 100.0, '{"zh-Hans":"牛奶海"}', '亚丁', 0)`,
  ).run();
  return { db, exec: executing(db) };
};

const noteRow = (db: DatabaseSync, id: string) =>
  db.prepare('SELECT * FROM notes WHERE id = ?').get(id) as Row;

const baseNote = (id: string, extra: Record<string, unknown> = {}) =>
  ({ id, kind: 'text', body: 'hello', createdAt: now, updatedAt: now, ...extra }) as never;

describe('insertNote', () => {
  it('writes the note and links its photos in order', () => {
    const { db, exec } = setup();
    seedPhoto(db, { id: 'a', takenAt: 1 });
    seedPhoto(db, { id: 'b', takenAt: 2 });
    insertNote(exec, {
      note: baseNote('n1', { kind: 'photoText', tripId: 't1', tripSource: 'auto' }),
      photoIds: ['b', 'a'],
      now,
    });
    expect(noteRow(db, 'n1')).toMatchObject({
      kind: 'photoText',
      trip_id: 't1',
      trip_source: 'auto',
    });
    const photos = all(db, notePhotosQuery(builder, 'n1'));
    expect(photos.map((p) => (p as Row).id)).toEqual(['b', 'a']);
  });

  it('refuses more photos than a note can hold, before writing anything', () => {
    const { db, exec } = setup();
    const ids = Array.from({ length: MAX_NOTE_PHOTOS + 1 }, (_, i) => `p${i}`);
    expect(() => insertNote(exec, { note: baseNote('n1'), photoIds: ids, now })).toThrow(
      RangeError,
    );
    expect(db.prepare('SELECT count(*) AS n FROM notes').get()).toEqual({ n: 0 });
  });
});

describe('noteDetailQuery and notePoiQuery', () => {
  it('joins the place and returns nothing for deleted notes', async () => {
    const { db, exec } = setup();
    db.prepare(
      "INSERT INTO notes (id, kind, poi_id, created_at, updated_at) VALUES ('n1', 'text', 'p1', 1, 1)",
    ).run();
    db.prepare(
      "INSERT INTO notes (id, kind, created_at, updated_at, deleted_at) VALUES ('n2', 'text', 1, 1, 5)",
    ).run();
    const [row] = await mapped(noteDetailQuery(exec, 'n1'));
    expect(row).toMatchObject({ id: 'n1', poiSubtitle: '亚丁', poiLat: 29 });
    expect(all(db, noteDetailQuery(builder, 'n2'))).toEqual([]);
    expect(all(db, notePoiQuery(builder, 'p1'))).toHaveLength(1);
    expect(all(db, notePoiQuery(builder, 'nope'))).toHaveLength(0);
  });
});

describe('notePhotosQuery', () => {
  it('skips removed links and deleted photos and keeps the original GPS apart from the corrected one', async () => {
    const { db, exec } = setup();
    seedPhoto(db, { id: 'a', lat: 1, lng: 2, correctedLat: 5, correctedLng: 6, takenAt: 1 });
    seedPhoto(db, { id: 'b', takenAt: 2 });
    seedPhoto(db, { id: 'gone', takenAt: 3, deletedAt: 9 });
    insertNote(exec, {
      note: baseNote('n1', { kind: 'photoText' }),
      photoIds: ['a', 'b', 'gone'],
      now,
    });
    db.prepare("UPDATE note_photos SET deleted_at = 1 WHERE photo_record_id = 'b'").run();
    const rows = await mapped(notePhotosQuery(exec, 'n1'));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: 'a', lat: 1, lng: 2, effectiveLat: 5, effectiveLng: 6 });
  });
});

describe('recentPhotosQuery', () => {
  it('returns available photos from the window, newest first, up to the limit', () => {
    const { db } = setup();
    seedPhoto(db, { id: 'old', takenAt: 100 });
    seedPhoto(db, { id: 'p1', takenAt: 1_000 });
    seedPhoto(db, { id: 'p2', takenAt: 2_000 });
    seedPhoto(db, { id: 'p3', takenAt: 3_000 });
    seedPhoto(db, { id: 'missing', takenAt: 4_000, status: 'missing' });
    seedPhoto(db, { id: 'undated', takenAt: null });
    const ids = (limit: number) =>
      (all(db, recentPhotosQuery(builder, { since: 1_000, limit })) as Row[]).map((r) => r.id);
    expect(ids(10)).toEqual(['p3', 'p2', 'p1']);
    expect(ids(2)).toEqual(['p3', 'p2']);
  });
});

describe('photoByMediaStoreIdQuery', () => {
  it('finds a photo by the MediaStore id on any volume, and only by whole ids', () => {
    const { db } = setup();
    seedPhoto(db, { id: 'a', sourceId: 'external_primary:1000012345' });
    seedPhoto(db, { id: 'b', sourceId: '1234-ABCD:77' });
    seedPhoto(db, { id: 'c', sourceId: 'external_primary:5', deletedAt: 3 });
    const find = (id: string) =>
      (all(db, photoByMediaStoreIdQuery(builder, id)) as Row[]).map((r) => r.id);
    expect(find('1000012345')).toEqual(['a']);
    expect(find('77')).toEqual(['b']);
    // Deleted records are not found.
    expect(find('5')).toEqual([]);
    expect(find('12345')).toEqual([]);
    // Not digits: never reaches the pattern.
    expect(find('%')).toEqual([]);
    expect(find('')).toEqual([]);
  });

  it('does not match folder photos', () => {
    const { db } = setup();
    db.prepare(
      `INSERT INTO photo_records (id, data_source_id, source_kind, source_id, updated_at)
       VALUES ('f', 'src', 'folder', 'auth/primary:77', 0)`,
    ).run();
    expect(all(db, photoByMediaStoreIdQuery(builder, '77'))).toEqual([]);
  });
});

describe('editing a note', () => {
  it('updates only the fields given', () => {
    const { db } = setup();
    db.prepare(
      "INSERT INTO notes (id, kind, body, transcript, created_at, updated_at) VALUES ('n', 'voice', 'b', 't', 1, 1)",
    ).run();
    run(db, updateNoteContentQuery(builder, { id: 'n', transcript: 'new', now: 50 }));
    expect(noteRow(db, 'n')).toMatchObject({ body: 'b', transcript: 'new', updated_at: 50 });
    run(
      db,
      updateNoteContentQuery(builder, { id: 'n', transcript: null, transcriptLang: 'zh', now: 60 }),
    );
    expect(noteRow(db, 'n')).toMatchObject({ transcript: null, transcript_lang: 'zh' });
  });

  it('sets the place with its source, ends the pending state, and clears it again', () => {
    const { db } = setup();
    db.prepare(
      `INSERT INTO notes (id, kind, poi_match_pending, check_in, created_at, updated_at)
       VALUES ('n', 'text', 1, 1, 1, 1)`,
    ).run();
    run(
      db,
      setNotePoiQuery(builder, {
        id: 'n',
        poiId: 'p1',
        source: 'manual',
        onSite: true,
        checkInDistanceM: 35,
        now: 9,
      }),
    );
    expect(noteRow(db, 'n')).toMatchObject({
      poi_id: 'p1',
      poi_source: 'manual',
      poi_match_pending: 0,
      on_site: 1,
      check_in_distance_m: 35,
    });
    run(
      db,
      setNotePoiQuery(builder, {
        id: 'n',
        poiId: null,
        source: 'manual',
        onSite: false,
        checkInDistanceM: null,
        now: 10,
      }),
    );
    expect(noteRow(db, 'n')).toMatchObject({
      poi_id: null,
      poi_source: null,
      on_site: 0,
      check_in_distance_m: null,
    });
  });

  it('keeps the check-in result when it is not passed', () => {
    const { db } = setup();
    db.prepare(
      "INSERT INTO notes (id, kind, on_site, check_in_distance_m, created_at, updated_at) VALUES ('n', 'text', 1, 20, 1, 1)",
    ).run();
    run(db, setNotePoiQuery(builder, { id: 'n', poiId: 'p1', source: 'manual', now: 2 }));
    expect(noteRow(db, 'n')).toMatchObject({ on_site: 1, check_in_distance_m: 20 });
  });

  it('applies the trip membership rules: leave remembers the trip, join clears the exclusion', () => {
    const { db } = setup();
    db.prepare(
      "INSERT INTO notes (id, kind, trip_id, trip_source, created_at, updated_at) VALUES ('n', 'text', 't1', 'auto', 1, 1)",
    ).run();
    run(
      db,
      setNoteTripQuery(builder, {
        id: 'n',
        choice: { tripId: null, tripSource: null, excludedTripId: 't1' },
        now: 5,
      }),
    );
    expect(noteRow(db, 'n')).toMatchObject({
      trip_id: null,
      trip_source: null,
      excluded_trip_id: 't1',
    });
    run(
      db,
      setNoteTripQuery(builder, {
        id: 'n',
        choice: { tripId: 't1', tripSource: 'manual', excludedTripId: null },
        now: 6,
      }),
    );
    expect(noteRow(db, 'n')).toMatchObject({
      trip_id: 't1',
      trip_source: 'manual',
      excluded_trip_id: null,
    });
  });

  it('soft-deletes the note and its photo links but not the photos', () => {
    const { db, exec } = setup();
    seedPhoto(db, { id: 'a' });
    insertNote(exec, { note: baseNote('n1', { kind: 'photoText' }), photoIds: ['a'], now });
    softDeleteNote(exec, { id: 'n1', now: 99 });
    expect(noteRow(db, 'n1')).toMatchObject({ deleted_at: 99 });
    expect(db.prepare('SELECT deleted_at FROM note_photos').get()).toEqual({ deleted_at: 99 });
    expect(db.prepare("SELECT deleted_at FROM photo_records WHERE id = 'a'").get()).toEqual({
      deleted_at: null,
    });
    expect(all(db, noteDetailQuery(builder, 'n1'))).toEqual([]);
  });

  it('records when a place was last used', () => {
    const { db } = setup();
    run(db, notePoiUsedQuery(builder, { poiId: 'p1', now: 777 }));
    expect(db.prepare("SELECT last_used_at FROM pois WHERE id = 'p1'").get()).toEqual({
      last_used_at: 777,
    });
  });
});

describe('the offline POI pass', () => {
  const seedPending = (db: DatabaseSync) => {
    const ins = db.prepare(
      `INSERT INTO notes (id, kind, lat, lng, poi_match_pending, poi_id, poi_source, created_at, updated_at, deleted_at)
       VALUES (?, 'text', ?, ?, ?, ?, ?, ?, 1, ?)`,
    );
    ins.run('late', 1, 2, 1, null, null, 30, null);
    ins.run('early', 1, 2, 1, null, null, 10, null);
    ins.run('no-fix', null, null, 1, null, null, 20, null);
    ins.run('done', 1, 2, 0, null, null, 5, null);
    ins.run('deleted', 1, 2, 1, null, null, 6, 99);
  };

  it('lists pending notes that have a position, oldest first', () => {
    const { db } = setup();
    seedPending(db);
    const rows = all(db, pendingPoiNotesQuery(builder)) as Row[];
    expect(rows.map((r) => r.id)).toEqual(['early', 'late']);
    expect(all(db, pendingPoiNotesQuery(builder, 1))).toHaveLength(1);
  });

  it('uses the partial index for the pending lookup', () => {
    const { db } = setup();
    const { sql, params } = pendingPoiNotesQuery(builder).toSQL();
    const plan = db
      .prepare(`EXPLAIN QUERY PLAN ${sql}`)
      .all(...(params as SQLInputValue[]))
      .map((r) => String(r.detail))
      .join('\n');
    expect(plan).toContain('notes_poi_pending');
  });

  it('links an automatic match, stores the check-in result and clears the flag', () => {
    const { db } = setup();
    seedPending(db);
    run(
      db,
      resolvePendingNotePoiQuery(builder, {
        id: 'early',
        poiId: 'p1',
        onSite: true,
        checkInDistanceM: 12,
        now: 50,
      }),
    );
    expect(noteRow(db, 'early')).toMatchObject({
      poi_id: 'p1',
      poi_source: 'auto',
      poi_match_pending: 0,
      on_site: 1,
      check_in_distance_m: 12,
    });
  });

  it('closes a note with no match without a place, and never overwrites a place set meanwhile', () => {
    const { db } = setup();
    seedPending(db);
    run(db, resolvePendingNotePoiQuery(builder, { id: 'late', poiId: null, now: 50 }));
    expect(noteRow(db, 'late')).toMatchObject({ poi_id: null, poi_match_pending: 0 });

    // The user picked a place while the pass was running: the late result is dropped.
    db.prepare("UPDATE notes SET poi_id = 'p1', poi_source = 'manual' WHERE id = 'early'").run();
    run(db, resolvePendingNotePoiQuery(builder, { id: 'early', poiId: 'p1', now: 60 }));
    expect(noteRow(db, 'early')).toMatchObject({ poi_source: 'manual', poi_match_pending: 1 });
  });

  it('ends the pending state of notes that have no position at all', () => {
    const { db } = setup();
    seedPending(db);
    run(db, clearPendingWithoutPositionQuery(builder, 70));
    expect(noteRow(db, 'no-fix')).toMatchObject({ poi_match_pending: 0 });
    expect(noteRow(db, 'late')).toMatchObject({ poi_match_pending: 1 });
  });
});
