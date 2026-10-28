import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import { drizzle } from 'drizzle-orm/sqlite-proxy';
import { describe, expect, it } from 'vitest';
import {
  applyCorrection,
  applyCorrectionQuery,
  clearCorrection,
  effectiveHeading,
  effectiveLocation,
  nearestLocatedPhotoQuery,
  photosForFixQuery,
  photosTakenBetweenQuery,
  SQL_IN_CHUNK,
  type SyncSqliteDb,
} from '../src';
import { builder, openMigrated, rows, seedPhoto, seedSource } from './helpers';

/**
 * A driver that runs statements on node:sqlite synchronously inside the proxy callback. The
 * helpers are written for the synchronous expo-sqlite driver and ignore the returned promise
 * of `.run()`, so this makes their writes happen in order, as they do on the device.
 */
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
const read = (db: DatabaseSync, id: string) =>
  db.prepare('SELECT * FROM photo_records WHERE id = ?').get(id) as Row;

const setup = () => {
  const db = openMigrated();
  seedSource(db);
  seedPhoto(db, { id: 'exif', lat: 35.68, lng: 139.76, heading: 90, takenAt: 1_000 });
  seedPhoto(db, { id: 'bare', takenAt: 2_000 });
  seedPhoto(db, { id: 'bare2', takenAt: 3_000 });
  return { db, exec: executing(db) };
};

describe('applyCorrection', () => {
  it('writes only the corrected columns and leaves the original metadata alone', () => {
    const { db, exec } = setup();
    const before = read(db, 'exif');
    applyCorrection(exec, {
      ids: ['exif'],
      now: 99,
      patch: {
        location: { lat: 10, lng: 20 },
        headingDeg: 45,
        headingReviewed: true,
        placeName: ' 武康路 ',
      },
    });
    const after = read(db, 'exif');
    expect(after).toMatchObject({
      corrected_lat: 10,
      corrected_lng: 20,
      corrected_heading_deg: 45,
      corrected_place_name: '武康路',
      heading_reviewed: 1,
      updated_at: 99,
    });
    // Every other column is exactly as before.
    const changed = Object.keys(after).filter((k) => after[k] !== before[k]);
    expect(changed.sort()).toEqual(
      [
        'corrected_heading_deg',
        'corrected_lat',
        'corrected_lng',
        'corrected_place_name',
        'heading_reviewed',
        'updated_at',
      ].sort(),
    );
  });

  it('makes the correction win over the original in the effective values', () => {
    const { db, exec } = setup();
    applyCorrection(exec, { ids: ['exif'], now: 1, patch: { location: { lat: 1, lng: 2 } } });
    const r = read(db, 'exif');
    expect(
      effectiveLocation({
        lat: r.lat as number,
        lng: r.lng as number,
        correctedLat: r.corrected_lat as number,
        correctedLng: r.corrected_lng as number,
      }),
    ).toEqual({ lat: 1, lng: 2, corrected: true });
    // The original coordinates are still there for the detail screen to show.
    expect(r).toMatchObject({ lat: 35.68, lng: 139.76 });
  });

  it('keeps a heading unknown: reviewed without a corrected heading', () => {
    const { db, exec } = setup();
    applyCorrection(exec, {
      ids: ['bare'],
      now: 5,
      patch: { headingDeg: null, headingReviewed: true },
    });
    const r = read(db, 'bare');
    expect(r).toMatchObject({ corrected_heading_deg: null, heading_reviewed: 1 });
    expect(
      effectiveHeading({ headingDeg: r.heading_deg as null, correctedHeadingDeg: null }),
    ).toBeNull();
  });

  it('normalizes headings into [0, 360)', () => {
    const { db, exec } = setup();
    applyCorrection(exec, { ids: ['bare'], now: 1, patch: { headingDeg: -15 } });
    expect(read(db, 'bare').corrected_heading_deg).toBe(345);
    applyCorrection(exec, { ids: ['bare'], now: 1, patch: { headingDeg: 360 } });
    expect(read(db, 'bare').corrected_heading_deg).toBe(0);
  });

  it('leaves parts that are not in the patch untouched', () => {
    const { db, exec } = setup();
    applyCorrection(exec, {
      ids: ['bare'],
      now: 1,
      patch: { location: { lat: 1, lng: 2 }, placeName: 'A' },
    });
    applyCorrection(exec, { ids: ['bare'], now: 2, patch: { headingDeg: 10 } });
    expect(read(db, 'bare')).toMatchObject({
      corrected_lat: 1,
      corrected_lng: 2,
      corrected_place_name: 'A',
      corrected_heading_deg: 10,
    });
  });

  it('applies one correction to several photos and skips deleted and unknown ids', () => {
    const { db, exec } = setup();
    db.prepare("UPDATE photo_records SET deleted_at = 1 WHERE id = 'bare2'").run();
    applyCorrection(exec, {
      ids: ['bare', 'bare2', 'nope'],
      now: 7,
      patch: { location: { lat: 31.2, lng: 121.4 }, placeName: '' },
    });
    expect(read(db, 'bare')).toMatchObject({ corrected_lat: 31.2, corrected_place_name: null });
    expect(read(db, 'bare2')).toMatchObject({ corrected_lat: null, updated_at: 0 });
    expect(read(db, 'exif')).toMatchObject({ corrected_lat: null });
  });

  it('processes more ids than fit one statement', () => {
    const { db, exec } = setup();
    const ids = Array.from({ length: SQL_IN_CHUNK * 2 + 5 }, (_, i) => `p${i}`);
    for (const id of ids) seedPhoto(db, { id, takenAt: 10 });
    applyCorrection(exec, { ids, now: 3, patch: { location: { lat: 5, lng: 6 } } });
    const n = db
      .prepare('SELECT count(*) AS n FROM photo_records WHERE corrected_lat = 5 AND updated_at = 3')
      .get() as { n: number };
    expect(n.n).toBe(ids.length);
  });

  it('rejects invalid values before writing anything', () => {
    const { db, exec } = setup();
    for (const location of [
      { lat: 91, lng: 0 },
      { lat: 0, lng: -181 },
      { lat: NaN, lng: 0 },
    ]) {
      expect(() =>
        applyCorrection(exec, { ids: ['bare'], now: 1, patch: { location, placeName: 'X' } }),
      ).toThrow(RangeError);
    }
    expect(() =>
      applyCorrection(exec, { ids: ['bare'], now: 1, patch: { headingDeg: Infinity } }),
    ).toThrow(RangeError);
    expect(read(db, 'bare')).toMatchObject({ corrected_place_name: null, updated_at: 0 });
  });

  it('does nothing for an empty patch or no ids', () => {
    const { db, exec } = setup();
    applyCorrection(exec, { ids: ['bare'], now: 9, patch: {} });
    applyCorrection(exec, { ids: [], now: 9, patch: { placeName: 'X' } });
    expect(read(db, 'bare').updated_at).toBe(0);
    expect(applyCorrectionQuery(builder, { ids: ['bare'], now: 1, patch: {} })).toBeNull();
  });
});

describe('clearCorrection', () => {
  it('drops position, heading, place name and the reviewed flag, never the original', () => {
    const { db, exec } = setup();
    applyCorrection(exec, {
      ids: ['exif', 'bare'],
      now: 1,
      patch: {
        location: { lat: 1, lng: 2 },
        headingDeg: 3,
        headingReviewed: true,
        placeName: 'X',
      },
    });
    clearCorrection(exec, { ids: ['exif'], now: 2 });
    expect(read(db, 'exif')).toMatchObject({
      lat: 35.68,
      lng: 139.76,
      heading_deg: 90,
      corrected_lat: null,
      corrected_lng: null,
      corrected_heading_deg: null,
      corrected_place_name: null,
      heading_reviewed: 0,
      updated_at: 2,
    });
    expect(read(db, 'bare')).toMatchObject({ corrected_lat: 1 });
  });
});

describe('photosForFixQuery', () => {
  it('returns originals, corrections and effective values by id', () => {
    const { db, exec } = setup();
    applyCorrection(exec, { ids: ['exif'], now: 1, patch: { location: { lat: 1, lng: 2 } } });
    const r = rows(db, photosForFixQuery(builder, ['exif', 'bare', 'missing']));
    expect(r.map((x) => x[0]).sort()).toEqual(['bare', 'exif']);
    const exif = r.find((x) => x[0] === 'exif')!;
    // Last three columns: effective lat, lng, heading.
    expect(exif.slice(-3)).toEqual([1, 2, 90]);
  });
});

describe('photosTakenBetweenQuery', () => {
  it('returns photos in the range with effective positions, and skips deleted ones', () => {
    const { db, exec } = setup();
    applyCorrection(exec, { ids: ['bare'], now: 1, patch: { location: { lat: 7, lng: 8 } } });
    db.prepare("UPDATE photo_records SET deleted_at = 1 WHERE id = 'bare2'").run();
    seedPhoto(db, { id: 'far', takenAt: 50_000, lat: 1, lng: 1 });
    const r = rows(db, photosTakenBetweenQuery(builder, { from: 1_000, to: 3_000 }));
    expect(r.map((x) => x[0]).sort()).toEqual(['bare', 'exif']);
    const bare = r.find((x) => x[0] === 'bare')!;
    // id, takenAt, takenOffsetMin, make, model, lat, lng, placeName
    expect(bare.slice(5, 7)).toEqual([7, 8]);
  });
});

describe('nearestLocatedPhotoQuery', () => {
  it('finds the closest located photo in time on any day', () => {
    const { db, exec } = setup();
    seedPhoto(db, { id: 'far', takenAt: 90_000, lat: 1, lng: 1 });
    seedPhoto(db, { id: 'no-time', lat: 2, lng: 2 });
    // 'exif' (1_000) has a position; 'bare' (2_000) has none yet, so it is not a candidate.
    expect(rows(db, nearestLocatedPhotoQuery(builder, 2_000))).toEqual([['exif', 35.68, 139.76]]);
    expect(rows(db, nearestLocatedPhotoQuery(builder, 80_000))).toEqual([['far', 1, 1]]);
    // A corrected position counts.
    applyCorrection(exec, { ids: ['bare'], now: 1, patch: { location: { lat: 7, lng: 8 } } });
    expect(rows(db, nearestLocatedPhotoQuery(builder, 2_100))).toEqual([['bare', 7, 8]]);
  });

  it('is empty when no photo has both a position and a time', () => {
    const db = openMigrated();
    seedSource(db);
    seedPhoto(db, { id: 'a', lat: 1, lng: 1 });
    expect(rows(db, nearestLocatedPhotoQuery(builder, 5))).toEqual([]);
  });
});
