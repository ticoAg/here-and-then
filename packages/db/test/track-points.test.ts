import type { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import {
  deleteRawSettingQuery,
  deleteTrackPointsQuery,
  existingTripIdsQuery,
  insertTrackPointsQuery,
  lastTrackPointTimeQuery,
  readRawSettingQuery,
  settingsFromRows,
  settingsQuery,
  TRACK_POINT_CHUNK_SIZE,
  trackPointCountQuery,
  trackPointsQuery,
  writeRawSettingQuery,
  type TrackPointInput,
} from '../src';
import { builder, openMigrated, rows, run } from './helpers';

const now = 1_760_000_000_000;

const trip = (db: DatabaseSync, id: string) =>
  db
    .prepare('INSERT INTO trips (id, name, status, updated_at) VALUES (?, ?, ?, ?)')
    .run(id, id, 'ended', now);

const point = (t: number, extra: Partial<TrackPointInput> = {}): TrackPointInput => ({
  t,
  lat: 35 + t * 1e-6,
  lng: 139,
  accuracyM: 8,
  altitudeM: null,
  speedMps: null,
  ...extra,
});

const insert = (db: DatabaseSync, tripId: string, points: TrackPointInput[]) =>
  run(db, insertTrackPointsQuery(builder, tripId, points));

describe('insertTrackPointsQuery', () => {
  it('stores the fields of a point', () => {
    const db = openMigrated();
    trip(db, 't1');
    insert(db, 't1', [point(1, { altitudeM: 40.5, speedMps: 1.25 })]);
    expect(rows(db, trackPointsQuery(builder, 't1'))).toEqual([
      ['t1', 1, 35.000001, 139, 8, 40.5, 1.25],
    ]);
  });

  it('ignores a point that is delivered again', () => {
    const db = openMigrated();
    trip(db, 't1');
    insert(db, 't1', [point(1), point(2)]);
    insert(db, 't1', [point(2, { lat: 1 }), point(3)]);
    const stored = rows(db, trackPointsQuery(builder, 't1'));
    expect(stored.map((r) => r[1])).toEqual([1, 2, 3]);
    // The first delivery wins.
    expect(stored[1]?.[2]).toBe(35.000002);
  });

  it('keeps the same time on different trips apart', () => {
    const db = openMigrated();
    trip(db, 't1');
    trip(db, 't2');
    insert(db, 't1', [point(1)]);
    insert(db, 't2', [point(1)]);
    expect(rows(db, trackPointCountQuery(builder, 't1'))).toEqual([[1]]);
    expect(rows(db, trackPointCountQuery(builder, 't2'))).toEqual([[1]]);
  });

  it('refuses points of a trip that does not exist', () => {
    const db = openMigrated();
    expect(() => insert(db, 'missing', [point(1)])).toThrow(/FOREIGN KEY/);
  });

  it('stays under the SQLite variable limit with a full chunk', () => {
    const db = openMigrated();
    trip(db, 't1');
    const chunk = Array.from({ length: TRACK_POINT_CHUNK_SIZE }, (_, i) => point(i + 1));
    const { params } = insertTrackPointsQuery(builder, 't1', chunk).toSQL();
    expect(params.length).toBeLessThan(999);
    insert(db, 't1', chunk);
    expect(rows(db, trackPointCountQuery(builder, 't1'))).toEqual([[TRACK_POINT_CHUNK_SIZE]]);
  });
});

describe('reading a trip route', () => {
  const seeded = () => {
    const db = openMigrated();
    trip(db, 't1');
    insert(db, 't1', [point(30), point(10), point(20), point(40)]);
    return db;
  };

  it('returns the points in time order', () => {
    expect(rows(seeded(), trackPointsQuery(builder, 't1')).map((r) => r[1])).toEqual([
      10, 20, 30, 40,
    ]);
  });

  it('limits to an inclusive time range', () => {
    const db = seeded();
    const times = (range: { from?: number; to?: number }) =>
      rows(db, trackPointsQuery(builder, 't1', range)).map((r) => r[1]);
    expect(times({ from: 20, to: 30 })).toEqual([20, 30]);
    expect(times({ from: 25 })).toEqual([30, 40]);
    expect(times({ to: 15 })).toEqual([10]);
  });

  it('returns nothing for another trip', () => {
    expect(rows(seeded(), trackPointsQuery(builder, 'other'))).toEqual([]);
  });

  it('reports the count and the newest time', () => {
    const db = seeded();
    expect(rows(db, trackPointCountQuery(builder, 't1'))).toEqual([[4]]);
    expect(rows(db, lastTrackPointTimeQuery(builder, 't1'))).toEqual([[40]]);
    expect(rows(db, lastTrackPointTimeQuery(builder, 'other'))).toEqual([[null]]);
  });

  it('uses the primary key for the route query', () => {
    const db = seeded();
    const { sql, params } = trackPointsQuery(builder, 't1').toSQL();
    const plan = db
      .prepare(`EXPLAIN QUERY PLAN ${sql}`)
      .all(...(params as string[]))
      .map((r) => String(r.detail))
      .join('\n');
    expect(plan).toMatch(/USING (COVERING )?INDEX|PRIMARY KEY/);
    expect(plan).not.toMatch(/SCAN track_points/);
  });

  it('deletes the route of one trip only', () => {
    const db = seeded();
    trip(db, 't2');
    insert(db, 't2', [point(1)]);
    run(db, deleteTrackPointsQuery(builder, 't1'));
    expect(rows(db, trackPointCountQuery(builder, 't1'))).toEqual([[0]]);
    expect(rows(db, trackPointCountQuery(builder, 't2'))).toEqual([[1]]);
  });
});

describe('existingTripIdsQuery', () => {
  it('returns the ids that are trips', () => {
    const db = openMigrated();
    trip(db, 'a');
    trip(db, 'b');
    expect(
      rows(db, existingTripIdsQuery(builder, ['a', 'zzz', 'b']))
        .map((r) => r[0])
        .sort(),
    ).toEqual(['a', 'b']);
  });
});

describe('raw settings', () => {
  it('insert, replace, read and delete a free-form key', () => {
    const db = openMigrated();
    run(db, writeRawSettingQuery(builder, 'track.s5Run', '{"a":1}', 1));
    run(db, writeRawSettingQuery(builder, 'track.s5Run', '{"a":2}', 2));
    expect(rows(db, readRawSettingQuery(builder, 'track.s5Run'))).toEqual([['{"a":2}']]);
    run(db, deleteRawSettingQuery(builder, 'track.s5Run'));
    expect(rows(db, readRawSettingQuery(builder, 'track.s5Run'))).toEqual([]);
  });

  it('are ignored by the typed settings', () => {
    const db = openMigrated();
    run(db, writeRawSettingQuery(builder, 'track.s5Run', '{"a":1}', 1));
    const stored = rows(db, settingsQuery(builder)).map(([key, value]) => ({
      key: key as string,
      value: value as string,
    }));
    expect(settingsFromRows(stored)).toEqual(settingsFromRows([]));
  });
});
