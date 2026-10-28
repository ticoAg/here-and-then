import type { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import {
  addNotesToTripQueries,
  addPhotosToTripQueries,
  autoAssignNotesQuery,
  autoAssignPhotosQuery,
  decideSuggestionQuery,
  decidedSuggestionsQuery,
  insertTrackPointsQueries,
  insertTripQuery,
  removeNotesFromTripQueries,
  removePhotosFromTripQueries,
  replaceTripEventsQueries,
  setTripStateQuery,
  trackPointsQuery,
  tripCandidatePhotosQuery,
  tripEventsQuery,
  tripLastActivityQuery,
  tripNotesQuery,
  tripPhotosQuery,
  tripSummariesQuery,
  unassignedPhotoCountQuery,
  type EventWrite,
  type SyncSqliteDb,
} from '../src';
import { drizzle } from 'drizzle-orm/sqlite-proxy';
import type { SQLInputValue } from 'node:sqlite';
import { builder, openMigrated, run, seedPhoto, seedSource } from './helpers';

/**
 * Runs a select that was built with `builder` and maps the rows the way the app sees them. The
 * proxy driver hands the SQL to node:sqlite and drizzle maps the array rows to the select's keys.
 */
async function read<T>(
  db: DatabaseSync,
  build: (live: SyncSqliteDb) => PromiseLike<T>,
): Promise<T> {
  const live = drizzle(async (sql, params, method) => {
    const stmt = db.prepare(sql);
    stmt.setReturnArrays(true);
    const args = params as SQLInputValue[];
    if (method === 'run') {
      stmt.run(...args);
      return { rows: [] };
    }
    const rows = stmt.all(...args) as unknown as unknown[][];
    return { rows: method === 'get' ? (rows[0] ?? []) : rows };
  }) as unknown as SyncSqliteDb;
  return build(live);
}

const NOW = 1_760_000_000_000;
const H = 3_600_000;

function setup() {
  const db = openMigrated();
  seedSource(db);
  return db;
}

const addTrip = (db: DatabaseSync, id: string, status = 'ended', startAt = 0) =>
  db
    .prepare('INSERT INTO trips (id, name, status, start_at, updated_at) VALUES (?, ?, ?, ?, 0)')
    .run(id, id, status, startAt);

const addNote = (db: DatabaseSync, id: string, createdAt: number) =>
  db
    .prepare("INSERT INTO notes (id, kind, created_at, updated_at) VALUES (?, 'text', ?, 0)")
    .run(id, createdAt);

const photoRow = (db: DatabaseSync, id: string) =>
  db
    .prepare(
      'SELECT trip_id t, trip_source s, excluded_trip_id x, event_id e FROM photo_records WHERE id = ?',
    )
    .get(id);

const runAll = (db: DatabaseSync, queries: { toSQL(): { sql: string; params: unknown[] } }[]) =>
  queries.forEach((q) => run(db, q));

describe('automatic assignment', () => {
  it('takes free photos in the range and nothing else', () => {
    const db = setup();
    addTrip(db, 't1', 'active');
    addTrip(db, 't2', 'ended', 0);
    seedPhoto(db, { id: 'before', takenAt: 99 });
    seedPhoto(db, { id: 'in', takenAt: 150 });
    seedPhoto(db, { id: 'edge', takenAt: 200 });
    seedPhoto(db, { id: 'after', takenAt: 201 });
    seedPhoto(db, { id: 'untimed' });
    seedPhoto(db, { id: 'other', takenAt: 160 });
    seedPhoto(db, { id: 'gone', takenAt: 170, deletedAt: 5 });
    db.exec("UPDATE photo_records SET trip_id = 't2', trip_source = 'manual' WHERE id = 'other'");

    const result = run(
      db,
      autoAssignPhotosQuery(builder, { tripId: 't1', fromMs: 100, toMs: 200, now: NOW }),
    );
    expect(result.changes).toBe(2);
    expect(photoRow(db, 'in')).toEqual({ t: 't1', s: 'auto', x: null, e: null });
    expect(photoRow(db, 'edge')).toMatchObject({ t: 't1' });
    for (const id of ['before', 'after', 'untimed', 'gone']) {
      expect(photoRow(db, id)).toMatchObject({ t: null });
    }
    expect(photoRow(db, 'other')).toMatchObject({ t: 't2', s: 'manual' });
  });

  it('skips photos the user removed from this trip, but not from another', () => {
    const db = setup();
    addTrip(db, 't1', 'active');
    addTrip(db, 't0');
    seedPhoto(db, { id: 'removed', takenAt: 150 });
    seedPhoto(db, { id: 'removed-elsewhere', takenAt: 151 });
    db.exec("UPDATE photo_records SET excluded_trip_id = 't1' WHERE id = 'removed'");
    db.exec("UPDATE photo_records SET excluded_trip_id = 't0' WHERE id = 'removed-elsewhere'");
    run(db, autoAssignPhotosQuery(builder, { tripId: 't1', fromMs: 100, toMs: 200, now: NOW }));
    expect(photoRow(db, 'removed')).toMatchObject({ t: null, x: 't1' });
    expect(photoRow(db, 'removed-elsewhere')).toMatchObject({ t: 't1', s: 'auto', x: 't0' });
  });

  it('assigns notes by their creation time with the same rules', () => {
    const db = setup();
    addTrip(db, 't1', 'active');
    addNote(db, 'free', 150);
    addNote(db, 'late', 250);
    addNote(db, 'excluded', 160);
    db.exec("UPDATE notes SET excluded_trip_id = 't1' WHERE id = 'excluded'");
    run(db, autoAssignNotesQuery(builder, { tripId: 't1', fromMs: 100, toMs: 200, now: NOW }));
    const rows = db.prepare('SELECT id, trip_id t, trip_source s FROM notes ORDER BY id').all();
    expect(rows).toEqual([
      { id: 'excluded', t: null, s: null },
      { id: 'free', t: 't1', s: 'auto' },
      { id: 'late', t: null, s: null },
    ]);
  });
});

describe('manual add and remove', () => {
  it('adds photos by hand, also from another trip, and forgets the removal', () => {
    const db = setup();
    addTrip(db, 't1');
    addTrip(db, 't2');
    seedPhoto(db, { id: 'free', takenAt: 1 });
    seedPhoto(db, { id: 'elsewhere', takenAt: 2 });
    seedPhoto(db, { id: 'removed', takenAt: 3 });
    db.exec("UPDATE photo_records SET trip_id = 't2', trip_source = 'auto' WHERE id = 'elsewhere'");
    db.exec("UPDATE photo_records SET excluded_trip_id = 't1' WHERE id = 'removed'");
    runAll(
      db,
      addPhotosToTripQueries(builder, {
        tripId: 't1',
        photoIds: ['free', 'elsewhere', 'removed'],
        now: NOW,
      }),
    );
    expect(photoRow(db, 'free')).toEqual({ t: 't1', s: 'manual', x: null, e: null });
    expect(photoRow(db, 'elsewhere')).toEqual({ t: 't1', s: 'manual', x: null, e: null });
    expect(photoRow(db, 'removed')).toEqual({ t: 't1', s: 'manual', x: null, e: null });
  });

  it('keeps the exclusion of another trip when adding to this one', () => {
    const db = setup();
    addTrip(db, 't1');
    addTrip(db, 't0');
    seedPhoto(db, { id: 'p', takenAt: 1 });
    db.exec("UPDATE photo_records SET excluded_trip_id = 't0'");
    runAll(db, addPhotosToTripQueries(builder, { tripId: 't1', photoIds: ['p'], now: NOW }));
    expect(photoRow(db, 'p')).toMatchObject({ t: 't1', x: 't0' });
  });

  it('does not touch photos already in the trip', () => {
    const db = setup();
    addTrip(db, 't1');
    seedPhoto(db, { id: 'p', takenAt: 1 });
    db.exec("UPDATE photo_records SET trip_id = 't1', trip_source = 'auto'");
    runAll(db, addPhotosToTripQueries(builder, { tripId: 't1', photoIds: ['p'], now: NOW }));
    expect(photoRow(db, 'p')).toMatchObject({ s: 'auto' });
  });

  it('removes photos and notes and remembers the trip', () => {
    const db = setup();
    addTrip(db, 't1');
    seedPhoto(db, { id: 'p', takenAt: 1 });
    seedPhoto(db, { id: 'loose', takenAt: 2 });
    addNote(db, 'n', 5);
    db.exec("UPDATE photo_records SET trip_id = 't1', trip_source = 'auto' WHERE id = 'p'");
    db.exec("UPDATE notes SET trip_id = 't1', trip_source = 'auto'");
    runAll(db, removePhotosFromTripQueries(builder, { photoIds: ['p', 'loose'], now: NOW }));
    runAll(db, removeNotesFromTripQueries(builder, { noteIds: ['n'], now: NOW }));
    expect(photoRow(db, 'p')).toEqual({ t: null, s: null, x: 't1', e: null });
    // A photo that was in no trip is not marked as removed from one.
    expect(photoRow(db, 'loose')).toEqual({ t: null, s: null, x: null, e: null });
    expect(db.prepare('SELECT trip_id t, excluded_trip_id x FROM notes').get()).toEqual({
      t: null,
      x: 't1',
    });
    // The photo is not brought back by the automatic assignment, but a manual add works.
    run(db, autoAssignPhotosQuery(builder, { tripId: 't1', fromMs: 0, toMs: 10, now: NOW }));
    expect(photoRow(db, 'p')).toMatchObject({ t: null });
    runAll(db, addNotesToTripQueries(builder, { tripId: 't1', noteIds: ['n'], now: NOW }));
    expect(
      db.prepare('SELECT trip_id t, trip_source s, excluded_trip_id x FROM notes').get(),
    ).toEqual({
      t: 't1',
      s: 'manual',
      x: null,
    });
  });
});

const ev = (
  id: string,
  orderIndex: number,
  photoIds: string[],
  noteIds: string[] = [],
): EventWrite => ({
  id,
  poiId: null,
  startAt: orderIndex * 10,
  endAt: orderIndex * 10 + 5,
  centerLat: 30,
  centerLng: 120,
  orderIndex,
  day: 1,
  photoIds,
  noteIds,
});

describe('events', () => {
  it('replaces generated events and links their records', () => {
    const db = setup();
    addTrip(db, 't1', 'active');
    for (const id of ['a', 'b', 'c']) seedPhoto(db, { id, takenAt: 1 });
    addNote(db, 'n', 1);
    db.exec("UPDATE photo_records SET trip_id = 't1'");
    db.exec("UPDATE notes SET trip_id = 't1'");

    runAll(
      db,
      replaceTripEventsQueries(builder, {
        tripId: 't1',
        events: [ev('e1', 0, ['a', 'b'], ['n']), ev('e2', 1, ['c'])],
        now: NOW,
      }),
    );
    const links = () => db.prepare('SELECT id, event_id e FROM photo_records ORDER BY id').all();
    expect(links()).toEqual([
      { id: 'a', e: 'e1' },
      { id: 'b', e: 'e1' },
      { id: 'c', e: 'e2' },
    ]);
    expect(db.prepare('SELECT event_id e FROM notes').get()).toEqual({ e: 'e1' });

    // Regenerate with another split: old events are gone, links are rewritten.
    runAll(
      db,
      replaceTripEventsQueries(builder, {
        tripId: 't1',
        events: [ev('e3', 0, ['a', 'b', 'c'], ['n'])],
        now: NOW + 1,
      }),
    );
    expect(db.prepare('SELECT id FROM events ORDER BY id').all()).toEqual([{ id: 'e3' }]);
    expect(links().every((l) => l.e === 'e3')).toBe(true);
  });

  it('keeps manual events and the records in them', () => {
    const db = setup();
    addTrip(db, 't1', 'active');
    seedPhoto(db, { id: 'a', takenAt: 1 });
    seedPhoto(db, { id: 'b', takenAt: 2 });
    db.exec("UPDATE photo_records SET trip_id = 't1'");
    db.prepare(
      "INSERT INTO events (id, trip_id, start_at, end_at, order_index, manual, updated_at) VALUES ('m', 't1', 0, 1, 0, 1, 0)",
    ).run();
    db.exec("UPDATE photo_records SET event_id = 'm' WHERE id = 'a'");
    runAll(
      db,
      replaceTripEventsQueries(builder, {
        tripId: 't1',
        events: [ev('g', 1, ['b'])],
        reorder: [{ id: 'm', orderIndex: 0, day: 1 }],
        now: NOW,
      }),
    );
    expect(db.prepare('SELECT id, manual m, order_index o FROM events ORDER BY o').all()).toEqual([
      { id: 'm', m: 1, o: 0 },
      { id: 'g', m: 0, o: 1 },
    ]);
    expect(photoRow(db, 'a')).toMatchObject({ e: 'm' });
    expect(photoRow(db, 'b')).toMatchObject({ e: 'g' });
  });

  it('can clear the events of a trip whose records all left', () => {
    const db = setup();
    addTrip(db, 't1', 'active');
    seedPhoto(db, { id: 'a', takenAt: 1 });
    db.exec("UPDATE photo_records SET trip_id = 't1'");
    runAll(
      db,
      replaceTripEventsQueries(builder, { tripId: 't1', events: [ev('e1', 0, ['a'])], now: NOW }),
    );
    runAll(db, removePhotosFromTripQueries(builder, { photoIds: ['a'], now: NOW }));
    runAll(db, replaceTripEventsQueries(builder, { tripId: 't1', events: [], now: NOW }));
    expect(db.prepare('SELECT count(*) n FROM events').get()).toEqual({ n: 0 });
  });

  it('lists events in order with their place', async () => {
    const db = setup();
    addTrip(db, 't1');
    db.prepare(
      "INSERT INTO pois (id, provider, provider_id, lat, lng, names, subtitle, updated_at) VALUES ('poi', 'osm', 'node/1', 1, 2, '{\"zh-Hans\":\"牛奶海\"}', '亚丁', 0)",
    ).run();
    runAll(
      db,
      replaceTripEventsQueries(builder, {
        tripId: 't1',
        events: [{ ...ev('e2', 1, []), poiId: 'poi' }, ev('e1', 0, [])],
        now: NOW,
      }),
    );
    const rows = await read(db, (l) => tripEventsQuery(l, 't1'));
    expect(rows.map((r) => r.id)).toEqual(['e1', 'e2']);
    expect(rows[1]).toMatchObject({ poiId: 'poi', poiSubtitle: '亚丁', poiLat: 1 });
    expect(rows[0]).toMatchObject({ poiId: null, poiNames: null });
  });
});

describe('reads', () => {
  it('summarises trips with counts and the earliest photo as the cover', async () => {
    const db = setup();
    addTrip(db, 'old', 'ended', 100);
    addTrip(db, 'new', 'active', 500);
    seedPhoto(db, { id: 'late', takenAt: 300 });
    seedPhoto(db, { id: 'early', takenAt: 200 });
    seedPhoto(db, { id: 'gone', takenAt: 100, deletedAt: 1 });
    db.exec("UPDATE photo_records SET trip_id = 'old'");
    addNote(db, 'n1', 250);
    db.exec("UPDATE notes SET trip_id = 'old'");
    runAll(
      db,
      replaceTripEventsQueries(builder, {
        tripId: 'old',
        events: [ev('e1', 0, []), ev('e2', 1, [])],
        now: NOW,
      }),
    );
    const rows = await read(db, (l) => tripSummariesQuery(l));
    expect(rows.map((r) => r.id)).toEqual(['new', 'old']);
    expect(rows[1]).toMatchObject({
      photoCount: 2,
      noteCount: 1,
      eventCount: 2,
      coverSourceKind: 'mediastore',
      coverSourceId: 'external_primary:early',
    });
    expect(rows[0]).toMatchObject({ photoCount: 0, coverSourceId: null });
  });

  it('lists the photos and notes of one trip in time order', async () => {
    const db = setup();
    addTrip(db, 't1');
    seedPhoto(db, { id: 'b', takenAt: 20, lat: 1, lng: 2, correctedLat: 3, correctedLng: 4 });
    seedPhoto(db, { id: 'a', takenAt: 10 });
    seedPhoto(db, { id: 'x', takenAt: 5 });
    db.exec("UPDATE photo_records SET trip_id = 't1' WHERE id <> 'x'");
    addNote(db, 'n2', 30);
    addNote(db, 'n1', 15);
    db.exec("UPDATE notes SET trip_id = 't1'");
    const photos = await read(db, (l) => tripPhotosQuery(l, 't1'));
    expect(photos.map((p) => p.id)).toEqual(['a', 'b']);
    expect(photos[1]).toMatchObject({ lat: 3, lng: 4 }); // the correction wins
    expect((await read(db, (l) => tripNotesQuery(l, 't1'))).map((n) => n.id)).toEqual(['n1', 'n2']);
  });

  it('reports the newest activity of a trip', async () => {
    const db = setup();
    addTrip(db, 't1', 'active', 5);
    expect(await read(db, (l) => tripLastActivityQuery(l, 't1'))).toEqual([
      { photoAt: null, noteAt: null, trackAt: null },
    ]);
    seedPhoto(db, { id: 'a', takenAt: 40 });
    db.exec("UPDATE photo_records SET trip_id = 't1'");
    addNote(db, 'n', 70);
    db.exec("UPDATE notes SET trip_id = 't1'");
    runAll(
      db,
      insertTrackPointsQueries(builder, {
        tripId: 't1',
        points: [{ t: 55, lat: 1, lng: 2, accuracyM: null, altitudeM: null, speedMps: null }],
      }),
    );
    expect(await read(db, (l) => tripLastActivityQuery(l, 't1'))).toEqual([
      { photoAt: 40, noteAt: 70, trackAt: 55 },
    ]);
  });

  it('offers candidates for a manual add and counts free photos in a range', async () => {
    const db = setup();
    addTrip(db, 't1');
    addTrip(db, 't2');
    seedPhoto(db, { id: 'free', takenAt: 10 });
    seedPhoto(db, { id: 'mine', takenAt: 11 });
    seedPhoto(db, { id: 'theirs', takenAt: 12 });
    seedPhoto(db, { id: 'out', takenAt: 99 });
    db.exec("UPDATE photo_records SET trip_id = 't1' WHERE id = 'mine'");
    db.exec("UPDATE photo_records SET trip_id = 't2' WHERE id = 'theirs'");
    const candidates = await read(db, (l) =>
      tripCandidatePhotosQuery(l, { tripId: 't1', fromMs: 0, toMs: 50 }),
    );
    expect(candidates.map((p) => p.id)).toEqual(['theirs', 'free']);
    expect(await read(db, (l) => unassignedPhotoCountQuery(l, { fromMs: 0, toMs: 50 }))).toEqual([
      { n: 1 },
    ]);
  });
});

describe('track points and suggestions', () => {
  const point = (t: number) => ({
    t,
    lat: 1 + t,
    lng: 2,
    accuracyM: 5,
    altitudeM: null,
    speedMps: 1,
  });

  it('stores points once, in chunks, and lists them by time', async () => {
    const db = setup();
    addTrip(db, 't1', 'active');
    const points = Array.from({ length: 250 }, (_, i) => point(1000 - i));
    runAll(db, insertTrackPointsQueries(builder, { tripId: 't1', points }));
    runAll(db, insertTrackPointsQueries(builder, { tripId: 't1', points: points.slice(0, 10) }));
    const stored = await read(db, (l) => trackPointsQuery(l, 't1'));
    expect(stored).toHaveLength(250);
    expect(stored[0]).toMatchObject({ t: 751, accuracyM: 5 });
  });

  it('remembers decided suggestions and lets a decision change', async () => {
    const db = setup();
    addTrip(db, 't1');
    run(
      db,
      decideSuggestionQuery(builder, {
        id: 'k',
        status: 'dismissed',
        startAt: 1,
        endAt: 2,
        tripId: null,
        now: NOW,
      }),
    );
    run(
      db,
      decideSuggestionQuery(builder, {
        id: 'k',
        status: 'accepted',
        startAt: 1,
        endAt: 3,
        tripId: 't1',
        now: NOW + 1,
      }),
    );
    expect(await read(db, (l) => decidedSuggestionsQuery(l))).toEqual([
      { id: 'k', status: 'accepted', startAt: 1, endAt: 3, tripId: 't1', updatedAt: NOW + 1 },
    ]);
  });
});

describe('trip lifecycle writes', () => {
  it('creates, ends and continues a trip, with one active trip at most', () => {
    const db = setup();
    run(
      db,
      insertTripQuery(builder, {
        id: 't1',
        name: 'Sichuan',
        status: 'active',
        startAt: NOW - 10 * H,
        updatedAt: NOW,
      }),
    );
    run(db, setTripStateQuery(builder, { id: 't1', status: 'ended', endAt: NOW, now: NOW }));
    expect(db.prepare('SELECT status, end_at e FROM trips').get()).toEqual({
      status: 'ended',
      e: NOW,
    });
    run(
      db,
      insertTripQuery(builder, {
        id: 't2',
        name: 'Other',
        status: 'active',
        startAt: NOW,
        updatedAt: NOW,
      }),
    );
    expect(() =>
      run(db, setTripStateQuery(builder, { id: 't1', status: 'active', endAt: null, now: NOW })),
    ).toThrow(/UNIQUE/);
  });
});
