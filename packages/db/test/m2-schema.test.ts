import type { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { activeTripQuery } from '../src/trips';
import { events, notes, notePhotos, pois, trackPoints, trips } from '../src/schema';
import { all, builder, openMigrated, run, seedPhoto, seedSource } from './helpers';

const now = 1_760_000_000_000;

const trip = (db: DatabaseSync, id: string, status = 'created') =>
  db
    .prepare('INSERT INTO trips (id, name, status, updated_at) VALUES (?, ?, ?, ?)')
    .run(id, id, status, now);

const note = (db: DatabaseSync, id: string, extra: Record<string, unknown> = {}) => {
  const cols = { id, kind: 'text', created_at: now, updated_at: now, ...extra };
  const names = Object.keys(cols);
  db.prepare(
    `INSERT INTO notes (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`,
  ).run(...(Object.values(cols) as (string | number | null)[]));
};

const poi = (db: DatabaseSync, id: string, extra: Record<string, unknown> = {}) => {
  const cols = {
    id,
    provider: 'osm',
    provider_id: `node/${id}`,
    lat: 1,
    lng: 2,
    names: '{}',
    updated_at: now,
    ...extra,
  };
  const names = Object.keys(cols);
  db.prepare(
    `INSERT INTO pois (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`,
  ).run(...(Object.values(cols) as (string | number | null)[]));
};

const plan = (db: DatabaseSync, sql: string) =>
  db
    .prepare(`EXPLAIN QUERY PLAN ${sql}`)
    .all()
    .map((r) => String(r.detail))
    .join('\n');

/** POI ids whose FTS row matches, in rank order. */
const search = (db: DatabaseSync, match: string) =>
  db
    .prepare(
      `SELECT p.id FROM pois_fts f JOIN pois p ON p.id = f.poi_id
       WHERE pois_fts MATCH ? AND p.deleted_at IS NULL ORDER BY rank, p.id`,
    )
    .all(match)
    .map((r) => r.id);

describe('M2 schema: trips', () => {
  it('default the creation options and keep planned places as JSON', () => {
    const db = openMigrated();
    trip(db, 't1');
    expect(
      db
        .prepare(
          'SELECT auto_add_photos a, auto_poi p, record_track r, planned_places pl, default_visibility v, end_at e FROM trips',
        )
        .get(),
    ).toEqual({ a: 1, p: 1, r: 0, pl: null, v: 'localOnly', e: null });

    run(
      db,
      builder.insert(trips).values({
        id: 't2',
        name: 'Sichuan',
        plannedPlaces: [{ name: 'Daocheng', poiId: 'p1' }, { name: 'Yading' }],
        recordTrack: true,
        updatedAt: now,
      }),
    );
    const row = db.prepare("SELECT planned_places, record_track FROM trips WHERE id = 't2'").get();
    expect(JSON.parse(String(row?.planned_places))).toEqual([
      { name: 'Daocheng', poiId: 'p1' },
      { name: 'Yading' },
    ]);
    expect(row?.record_track).toBe(1);
  });

  it('find the active trip, ignoring ended and deleted ones', () => {
    const db = openMigrated();
    expect(all(db, activeTripQuery(builder))).toEqual([]);
    trip(db, 'old', 'ended');
    db.prepare(
      "INSERT INTO trips (id, name, status, updated_at, deleted_at) VALUES ('gone', 'g', 'active', 0, 1)",
    ).run();
    expect(all(db, activeTripQuery(builder))).toEqual([]);
    trip(db, 'now', 'active');
    expect(all(db, activeTripQuery(builder)).map((r) => r.id)).toEqual(['now']);
  });

  it('still allow one active trip only', () => {
    const db = openMigrated();
    trip(db, 't1', 'active');
    expect(() => trip(db, 't2', 'active')).toThrow(/UNIQUE/);
  });
});

describe('M2 schema: membership of photos and notes', () => {
  it('start in no trip, with the exclusion empty', () => {
    const db = openMigrated();
    seedSource(db);
    seedPhoto(db, { id: 'p1' });
    note(db, 'n1');
    expect(
      db
        .prepare(
          'SELECT trip_id, trip_source, excluded_trip_id, poi_id, poi_source FROM photo_records',
        )
        .get(),
    ).toEqual({
      trip_id: null,
      trip_source: null,
      excluded_trip_id: null,
      poi_id: null,
      poi_source: null,
    });
    expect(db.prepare('SELECT trip_id, trip_source, excluded_trip_id FROM notes').get()).toEqual({
      trip_id: null,
      trip_source: null,
      excluded_trip_id: null,
    });
  });

  it('remove a photo from its trip and remember the exclusion', () => {
    const db = openMigrated();
    seedSource(db);
    seedPhoto(db, { id: 'p1', takenAt: 10 });
    seedPhoto(db, { id: 'p2', takenAt: 20 });
    trip(db, 't1', 'active');
    db.exec("UPDATE photo_records SET trip_id = 't1', trip_source = 'auto'");
    // 移出主题
    db.exec(
      "UPDATE photo_records SET trip_id = NULL, trip_source = NULL, excluded_trip_id = 't1' WHERE id = 'p1'",
    );
    // The auto-assignment rule picks up p2's siblings but never the excluded p1.
    db.exec("UPDATE photo_records SET trip_id = NULL, trip_source = NULL WHERE id = 'p2'");
    const candidates = db
      .prepare(
        `SELECT id FROM photo_records
         WHERE trip_id IS NULL AND (excluded_trip_id IS NULL OR excluded_trip_id <> ?) ORDER BY id`,
      )
      .all('t1')
      .map((r) => r.id);
    expect(candidates).toEqual(['p2']);
    expect(
      plan(db, "SELECT id FROM photo_records WHERE trip_id = 't1' ORDER BY taken_at"),
    ).toContain('photo_records_trip');
  });

  it('reject membership in a trip that does not exist', () => {
    const db = openMigrated();
    seedSource(db);
    seedPhoto(db, { id: 'p1' });
    expect(() => db.exec("UPDATE photo_records SET trip_id = 'nope'")).toThrow(/FOREIGN KEY/);
    expect(() => db.exec("UPDATE photo_records SET excluded_trip_id = 'nope'")).toThrow(
      /FOREIGN KEY/,
    );
    expect(() => note(db, 'n1', { trip_id: 'nope' })).toThrow(/FOREIGN KEY/);
    expect(() => note(db, 'n2', { excluded_trip_id: 'nope' })).toThrow(/FOREIGN KEY/);
  });
});

describe('M2 schema: events', () => {
  it('store order, day and the manual flag, and can be regenerated', () => {
    const db = openMigrated();
    seedSource(db);
    seedPhoto(db, { id: 'p1' });
    trip(db, 't1');
    db.exec(
      "INSERT INTO events (id, trip_id, start_at, end_at, updated_at) VALUES ('e1', 't1', 1, 2, 0)",
    );
    expect(db.prepare('SELECT order_index, day, manual FROM events').get()).toEqual({
      order_index: 0,
      day: 1,
      manual: 0,
    });

    db.exec("UPDATE photo_records SET event_id = 'e1'");
    note(db, 'n1', { event_id: 'e1' });
    // Regeneration clears the links first; deleting a linked event is refused.
    expect(() => db.exec("DELETE FROM events WHERE manual = 0 AND trip_id = 't1'")).toThrow(
      /FOREIGN KEY/,
    );
    db.exec("UPDATE photo_records SET event_id = NULL WHERE event_id = 'e1'");
    db.exec("UPDATE notes SET event_id = NULL WHERE event_id = 'e1'");
    db.exec("DELETE FROM events WHERE manual = 0 AND trip_id = 't1'");
    expect(db.prepare('SELECT count(*) c FROM events').get()).toEqual({ c: 0 });
  });

  it('write through the typed table with poi and center', () => {
    const db = openMigrated();
    trip(db, 't1');
    poi(db, 'x');
    run(
      db,
      builder.insert(events).values({
        id: 'e1',
        tripId: 't1',
        poiId: 'x',
        startAt: 1,
        endAt: 2,
        centerLat: 10,
        centerLng: 20,
        orderIndex: 3,
        day: 2,
        updatedAt: 0,
      }),
    );
    expect(
      db.prepare('SELECT poi_id, center_lat, center_lng, order_index, day FROM events').get(),
    ).toEqual({ poi_id: 'x', center_lat: 10, center_lng: 20, order_index: 3, day: 2 });
  });
});

describe('M2 schema: track points', () => {
  it('are unique per trip and time, and ordered by the primary key', () => {
    const db = openMigrated();
    trip(db, 't1');
    trip(db, 't2');
    const add = (tripId: string, t: number) =>
      run(db, builder.insert(trackPoints).values({ tripId, t, lat: 1, lng: 2 }));
    add('t1', 300);
    add('t1', 100);
    add('t2', 100);
    expect(() => add('t1', 100)).toThrow(/UNIQUE|PRIMARY/);
    expect(
      db.prepare("SELECT t FROM track_points WHERE trip_id = 't1' AND t >= 0 ORDER BY t").all(),
    ).toEqual([{ t: 100 }, { t: 300 }]);
    expect(
      plan(
        db,
        "SELECT t FROM track_points WHERE trip_id = 't1' AND t BETWEEN 0 AND 500 ORDER BY t",
      ),
    ).toMatch(
      /SEARCH track_points USING (COVERING )?INDEX sqlite_autoindex_track_points_1 \(trip_id=\?/,
    );
    expect(db.prepare('SELECT accuracy, altitude, speed FROM track_points LIMIT 1').get()).toEqual({
      accuracy: null,
      altitude: null,
      speed: null,
    });
  });

  it('reject points of an unknown trip', () => {
    const db = openMigrated();
    expect(() =>
      run(db, builder.insert(trackPoints).values({ tripId: 'nope', t: 1, lat: 1, lng: 2 })),
    ).toThrow(/FOREIGN KEY/);
  });
});

describe('M2 schema: notes', () => {
  it('default the check-in, offline and visibility fields', () => {
    const db = openMigrated();
    note(db, 'n1');
    expect(
      db
        .prepare(
          `SELECT check_in, on_site, check_in_distance_m, poi_match_pending, storage_state,
                  transcript, location_source, duration_ms FROM notes`,
        )
        .get(),
    ).toEqual({
      check_in: 0,
      on_site: 0,
      check_in_distance_m: null,
      poi_match_pending: 0,
      storage_state: 'localOnly',
      transcript: null,
      location_source: null,
      duration_ms: null,
    });
  });

  it('keep a voice note with an editable transcript and a check-in with its distance', () => {
    const db = openMigrated();
    poi(db, 'x');
    run(
      db,
      builder.insert(notes).values({
        id: 'n1',
        kind: 'voice',
        mediaRef: 'notes/n1.m4a',
        durationMs: 61_000,
        transcript: '到了',
        transcriptLang: 'zh',
        checkIn: true,
        onSite: true,
        checkInDistanceM: 35.5,
        poiId: 'x',
        poiSource: 'auto',
        locationSource: 'device',
        locationAccuracyM: 8,
        lat: 1,
        lng: 2,
        createdAt: now,
        updatedAt: now,
      }),
    );
    expect(
      db.prepare('SELECT check_in, on_site, check_in_distance_m, transcript FROM notes').get(),
    ).toEqual({ check_in: 1, on_site: 1, check_in_distance_m: 35.5, transcript: '到了' });
    db.exec("UPDATE notes SET transcript = '到了。'");
    expect(db.prepare('SELECT transcript FROM notes').get()).toEqual({ transcript: '到了。' });
  });

  it('find notes waiting for a POI match through the partial index', () => {
    const db = openMigrated();
    note(db, 'n1', { poi_match_pending: 1 });
    note(db, 'n2');
    note(db, 'n3', { poi_match_pending: 1, deleted_at: now });
    const sql = 'SELECT id FROM notes WHERE poi_match_pending = 1 AND deleted_at IS NULL';
    expect(db.prepare(sql).all()).toEqual([{ id: 'n1' }]);
    expect(plan(db, sql)).toContain('notes_poi_pending');
  });

  it('attach photos once each and keep their order', () => {
    const db = openMigrated();
    seedSource(db);
    seedPhoto(db, { id: 'p1' });
    seedPhoto(db, { id: 'p2' });
    note(db, 'n1', { kind: 'photoText' });
    const attach = (photo: string, position: number, note = 'n1') =>
      run(
        db,
        builder
          .insert(notePhotos)
          .values({ noteId: note, photoRecordId: photo, position, updatedAt: now }),
      );
    attach('p2', 0);
    attach('p1', 1);
    expect(() => attach('p1', 2)).toThrow(/UNIQUE|PRIMARY/);
    expect(() => attach('nope', 3)).toThrow(/FOREIGN KEY/);
    expect(() => attach('p1', 0, 'nope')).toThrow(/FOREIGN KEY/);
    expect(
      db
        .prepare('SELECT photo_record_id id FROM note_photos WHERE note_id = ? ORDER BY position')
        .all('n1'),
    ).toEqual([{ id: 'p2' }, { id: 'p1' }]);
  });
});

describe('M2 schema: trip suggestions', () => {
  it('remember a decision once per suggestion key', () => {
    const db = openMigrated();
    trip(db, 't1');
    const add = (id: string, status: string, tripId: string | null = null) =>
      db
        .prepare(
          'INSERT INTO trip_suggestions (id, status, start_at, end_at, trip_id, updated_at) VALUES (?, ?, 1, 2, ?, 0)',
        )
        .run(id, status, tripId);
    add('2026-05-01|2026-05-04|u0x', 'dismissed');
    add('2026-06-01|2026-06-03|u1y', 'accepted', 't1');
    expect(() => add('2026-05-01|2026-05-04|u0x', 'dismissed')).toThrow(/UNIQUE|PRIMARY/);
    expect(() => add('k', 'accepted', 'nope')).toThrow(/FOREIGN KEY/);
    expect(db.prepare("SELECT id FROM trip_suggestions WHERE status = 'dismissed'").all()).toEqual([
      { id: '2026-05-01|2026-05-04|u0x' },
    ]);
  });
});

describe('M2 schema: pois and the FTS5 index', () => {
  const cows = {
    names: '{"zh-Hans":"洛绒牛场"}',
    search_text: '洛绒牛场',
    search_pinyin: 'luorongniuchang',
    search_initials: 'lrncc',
  };

  it('keep the provider key unique and default the search columns and cache stamps', () => {
    const db = openMigrated();
    poi(db, 'a', { provider_id: 'node/1' });
    expect(() => poi(db, 'b', { provider_id: 'node/1' })).toThrow(/UNIQUE/);
    expect(
      db
        .prepare(
          'SELECT search_text, search_pinyin, search_kana, cached_at, last_used_at, subtitle FROM pois',
        )
        .get(),
    ).toEqual({
      search_text: '',
      search_pinyin: '',
      search_kana: '',
      cached_at: null,
      last_used_at: null,
      subtitle: null,
    });
  });

  it('link a photo to a poi, index only', () => {
    const db = openMigrated();
    seedSource(db);
    seedPhoto(db, { id: 'p1' });
    poi(db, 'x');
    db.exec("UPDATE photo_records SET poi_id = 'x', poi_source = 'manual'");
    expect(db.prepare('SELECT poi_id, poi_source FROM photo_records').get()).toEqual({
      poi_id: 'x',
      poi_source: 'manual',
    });
    expect(plan(db, "SELECT id FROM photo_records WHERE poi_id = 'x'")).toContain(
      'photo_records_poi',
    );
    expect(() => db.exec("UPDATE photo_records SET poi_id = 'nope'")).toThrow(/FOREIGN KEY/);
  });

  it('search by prefix of the name, the pinyin and the initials', () => {
    const db = openMigrated();
    poi(db, 'cows', cows);
    poi(db, 'milk', {
      names: '{"zh-Hans":"牛奶海"}',
      search_text: '牛奶海',
      search_pinyin: 'niunaihai',
      search_initials: 'nnh',
    });
    expect(search(db, 'search_initials : nnh*')).toEqual(['milk']);
    expect(search(db, 'search_pinyin : niuna*')).toEqual(['milk']);
    expect(search(db, 'search_pinyin : luorong*')).toEqual(['cows']);
    expect(search(db, 'search_text : 洛绒*')).toEqual(['cows']);
    expect(search(db, '{search_pinyin search_initials} : n*')).toEqual(['milk']);
  });

  it('search Japanese by kana and romaji, and English by word prefix', () => {
    const db = openMigrated();
    poi(db, 'tower', {
      names: '{"en":"Tokyo Tower","ja":"東京タワー"}',
      search_text: 'tokyo tower 東京タワー',
      search_kana: 'とうきょうたわー',
      search_romaji: 'toukyoutawaa',
    });
    expect(search(db, 'search_romaji : toukyou*')).toEqual(['tower']);
    expect(search(db, 'search_kana : とうきょう*')).toEqual(['tower']);
    expect(search(db, 'search_text : tow*')).toEqual(['tower']);
    expect(search(db, 'search_text : "tokyo tower"')).toEqual(['tower']);
    // Accents fold: "Café" is found by "cafe".
    poi(db, 'cafe', { search_text: 'café de flore' });
    expect(search(db, 'search_text : cafe*')).toEqual(['cafe']);
  });

  it('keep the index in step with updates and deletes, and skip soft-deleted places', () => {
    const db = openMigrated();
    poi(db, 'cows', cows);
    expect(search(db, 'search_initials : lrn*')).toEqual(['cows']);

    db.exec("UPDATE pois SET search_initials = 'xyz' WHERE id = 'cows'");
    expect(search(db, 'search_initials : lrn*')).toEqual([]);
    expect(search(db, 'search_initials : xyz*')).toEqual(['cows']);
    expect(db.prepare('SELECT count(*) c FROM pois_fts').get()).toEqual({ c: 1 });

    // Touching other columns (the cache stamp) neither duplicates nor drops the row.
    db.exec("UPDATE pois SET last_used_at = 5, cached_at = 6 WHERE id = 'cows'");
    expect(db.prepare('SELECT count(*) c FROM pois_fts').get()).toEqual({ c: 1 });

    db.exec(`UPDATE pois SET deleted_at = ${now} WHERE id = 'cows'`);
    expect(search(db, 'search_initials : xyz*')).toEqual([]);

    db.exec("DELETE FROM pois WHERE id = 'cows'");
    expect(db.prepare('SELECT count(*) c FROM pois_fts').get()).toEqual({ c: 0 });
  });

  it('upsert a cached place by its provider key without duplicating the index', () => {
    const db = openMigrated();
    const upsert = (initials: string) =>
      run(
        db,
        builder
          .insert(pois)
          .values({
            id: `id-${initials}`,
            provider: 'osm',
            providerId: 'node/9',
            lat: 1,
            lng: 2,
            names: { en: 'X' },
            searchInitials: initials,
            updatedAt: now,
          })
          .onConflictDoUpdate({
            target: [pois.provider, pois.providerId],
            set: { searchInitials: initials },
          }),
      );
    upsert('aaa');
    upsert('bbb');
    expect(db.prepare('SELECT id FROM pois').all()).toEqual([{ id: 'id-aaa' }]);
    expect(search(db, 'search_initials : bbb*')).toEqual(['id-aaa']);
    expect(search(db, 'search_initials : aaa*')).toEqual([]);
  });
});
