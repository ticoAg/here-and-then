import { describe, expect, it } from 'vitest';
import {
  effectiveHeading,
  effectiveLocation,
  existingPhotosQuery,
  fingerprintsQuery,
  indexedPhotosQuery,
  insertScanRunQuery,
  lastScanRunQuery,
  libraryStatsQuery,
  photoByIdQuery,
  photoListQuery,
  photosInBboxQuery,
  pruneScanRunsQuery,
  setPhotoStatusQuery,
  setSourceAccessQueries,
  sourceCountsQuery,
  summarizeSourceCounts,
  totalSourceCounts,
} from '../src';
import { builder, openMigrated, rows, run, seedPhoto, seedSource } from './helpers';

const ids = (r: { id: unknown }[]) => r.map((x) => x.id);

describe('effective values', () => {
  it('prefers a complete correction over the original', () => {
    const base = { lat: 1, lng: 2, correctedLat: null, correctedLng: null };
    expect(effectiveLocation(base)).toEqual({ lat: 1, lng: 2, corrected: false });
    expect(effectiveLocation({ ...base, correctedLat: 10, correctedLng: 20 })).toEqual({
      lat: 10,
      lng: 20,
      corrected: true,
    });
    expect(effectiveLocation({ ...base, lat: null, lng: null })).toBeNull();
  });

  it('ignores a half-filled correction instead of mixing coordinates', () => {
    expect(effectiveLocation({ lat: 1, lng: 2, correctedLat: 10, correctedLng: null })).toEqual({
      lat: 1,
      lng: 2,
      corrected: false,
    });
  });

  it('prefers the corrected heading and keeps 0 as a real heading', () => {
    expect(effectiveHeading({ headingDeg: 90, correctedHeadingDeg: null })).toBe(90);
    expect(effectiveHeading({ headingDeg: 90, correctedHeadingDeg: 0 })).toBe(0);
    expect(effectiveHeading({ headingDeg: null, correctedHeadingDeg: null })).toBeNull();
  });

  it('SQL and JS agree on a seeded row', () => {
    const db = openMigrated();
    seedSource(db);
    seedPhoto(db, {
      id: 'a',
      lat: 1,
      lng: 2,
      heading: 90,
      correctedLat: 10,
      correctedLng: 20,
      correctedHeading: 0,
      placeName: 'Home',
    });
    const [vals] = rows(db, photoByIdQuery(builder, 'a'));
    // The last three selected columns are effectiveLat, effectiveLng, effectiveHeadingDeg.
    expect(vals!.slice(-3)).toEqual([10, 20, 0]);
  });
});

describe('photosInBboxQuery', () => {
  const setup = () => {
    const db = openMigrated();
    seedSource(db);
    seedPhoto(db, { id: 'tokyo', lat: 35.68, lng: 139.76, heading: 90, takenAt: 3 });
    seedPhoto(db, { id: 'osaka', lat: 34.69, lng: 135.5, takenAt: 2 });
    seedPhoto(db, { id: 'nowhere', takenAt: 1 });
    seedPhoto(db, { id: 'fiji', lat: -17.7, lng: 178.4, takenAt: 5 });
    seedPhoto(db, { id: 'samoa', lat: -13.8, lng: -172.1, takenAt: 4 });
    return db;
  };
  const japan = { south: 30, west: 129, north: 46, east: 146 };

  it('returns photos with a position inside the box, newest first, with effective values', () => {
    const db = setup();
    // drizzle selects by position: id first, then source and time columns, then lat, lng, heading.
    const r = rows(db, photosInBboxQuery(builder, japan));
    expect(r.map((x) => x[0])).toEqual(['tokyo', 'osaka']);
    expect(r[0]!.slice(-4, -1)).toEqual([35.68, 139.76, 90]); // effective lat, lng, heading (place name is last)
  });

  it('uses a correction to move a photo into or out of the box', () => {
    const db = setup();
    db.prepare(
      "UPDATE photo_records SET corrected_lat = 35.0, corrected_lng = 139.0 WHERE id = 'nowhere'",
    ).run();
    db.prepare(
      "UPDATE photo_records SET corrected_lat = 0.5, corrected_lng = 0.5 WHERE id = 'tokyo'",
    ).run();
    const r = rows(db, photosInBboxQuery(builder, japan));
    expect(r.map((x) => x[0])).toEqual(['osaka', 'nowhere']);
  });

  it('handles a box that crosses the antimeridian', () => {
    const db = setup();
    const pacific = { south: -20, west: 170, north: -10, east: -170 };
    const r = rows(db, photosInBboxQuery(builder, pacific));
    expect(r.map((x) => x[0])).toEqual(['fiji', 'samoa']);
  });

  it('filters by heading and by status, and skips deleted records', () => {
    const db = setup();
    db.prepare("UPDATE photo_records SET source_status = 'missing' WHERE id = 'osaka'").run();
    db.prepare("UPDATE photo_records SET deleted_at = 9 WHERE id = 'fiji'").run();
    const world = { south: -90, west: -180, north: 90, east: 180 };
    const first = (f: Parameters<typeof photosInBboxQuery>[2]) =>
      rows(db, photosInBboxQuery(builder, world, f)).map((x) => x[0]);
    expect(first({})).toEqual(['samoa', 'tokyo', 'osaka']); // missing originals stay on the map by default
    expect(first({ statuses: ['available'] })).toEqual(['samoa', 'tokyo']);
    expect(first({ heading: 'known' })).toEqual(['tokyo']);
    expect(first({ heading: 'unknown' })).toEqual(['samoa', 'osaka']);
  });
});

describe('photoListQuery', () => {
  it('filters by source and by whether the photo has a position', () => {
    const db = openMigrated();
    seedSource(db, 'a');
    seedSource(db, 'b', 'folder');
    seedPhoto(db, { id: '1', dataSourceId: 'a', lat: 1, lng: 1, takenAt: 10 });
    seedPhoto(db, { id: '2', dataSourceId: 'a', takenAt: 20 });
    seedPhoto(db, { id: '3', dataSourceId: 'b', takenAt: 30, status: 'missing' });
    const q = (f: Parameters<typeof photoListQuery>[1]) =>
      rows(db, photoListQuery(builder, f)).map((x) => x[0]);
    expect(q({})).toEqual(['3', '2', '1']);
    expect(q({ dataSourceId: 'a' })).toEqual(['2', '1']);
    expect(q({ location: 'unknown' })).toEqual(['3', '2']);
    expect(q({ location: 'known' })).toEqual(['1']);
    expect(q({ statuses: ['missing'] })).toEqual(['3']);
    expect(q({ statuses: [] })).toEqual([]);
  });
});

describe('source counts', () => {
  it('counts records per source and state, including deleted originals', () => {
    const db = openMigrated();
    seedSource(db, 'a');
    seedSource(db, 'b', 'folder');
    seedPhoto(db, { id: '1', dataSourceId: 'a' });
    seedPhoto(db, { id: '2', dataSourceId: 'a' });
    seedPhoto(db, { id: '3', dataSourceId: 'b' });
    seedPhoto(db, { id: '4', dataSourceId: 'b', status: 'missing' });
    seedPhoto(db, { id: '5', dataSourceId: 'b', status: 'missing' });
    seedPhoto(db, { id: '6', dataSourceId: 'b', status: 'noAccess' });
    seedPhoto(db, { id: '7', dataSourceId: 'b', deletedAt: 5 }); // soft-deleted: not counted
    const rowsOut = rows(db, sourceCountsQuery(builder)).map(([dataSourceId, status, n]) => ({
      dataSourceId,
      status,
      n,
    })) as Parameters<typeof summarizeSourceCounts>[0];
    const counts = summarizeSourceCounts(rowsOut);
    expect(counts.get('a')).toEqual({
      total: 2,
      available: 2,
      cloudOnly: 0,
      missing: 0,
      noAccess: 0,
    });
    expect(counts.get('b')).toEqual({
      total: 4,
      available: 1,
      cloudOnly: 0,
      missing: 2,
      noAccess: 1,
    });
    expect(totalSourceCounts(counts.values())).toEqual({
      total: 6,
      available: 3,
      cloudOnly: 0,
      missing: 2,
      noAccess: 1,
    });
  });
});

describe('libraryStatsQuery with corrections', () => {
  it('counts effective position and heading, and honours statuses and source filters', () => {
    const db = openMigrated();
    seedSource(db, 'a');
    seedSource(db, 'b');
    seedPhoto(db, { id: '1', dataSourceId: 'a', lat: 1, lng: 1, heading: 10 });
    seedPhoto(db, { id: '2', dataSourceId: 'a', correctedLat: 2, correctedLng: 2 }); // located by correction only
    seedPhoto(db, { id: '3', dataSourceId: 'a', correctedHeading: 45 }); // heading by correction only
    seedPhoto(db, { id: '4', dataSourceId: 'b', status: 'missing' });
    // total, with GPS, with heading, without GPS
    const stats = (opts?: Parameters<typeof libraryStatsQuery>[1]) =>
      rows(db, libraryStatsQuery(builder, opts))[0];
    expect(stats()).toEqual([3, 2, 2, 1]); // available only by default
    expect(stats({ statuses: ['available', 'missing'] })).toEqual([4, 2, 2, 2]);
    expect(stats({ dataSourceId: 'b', statuses: ['missing'] })).toEqual([1, 0, 0, 1]);
  });
});

describe('scanner support queries', () => {
  it('existingPhotosQuery returns only the asked ids of the source', () => {
    const db = openMigrated();
    seedSource(db, 'a');
    seedSource(db, 'b');
    seedPhoto(db, { id: '1', sourceId: 'x:1', dataSourceId: 'a', lat: 5, lng: 6 });
    seedPhoto(db, { id: '2', sourceId: 'x:2', dataSourceId: 'a' });
    seedPhoto(db, { id: '3', sourceId: 'x:3', dataSourceId: 'b' });
    const r = rows(
      db,
      existingPhotosQuery(builder, { dataSourceId: 'a', sourceIds: ['x:1', 'x:3'] }),
    );
    expect(r).toHaveLength(1);
    expect(r[0]!.slice(0, 4)).toEqual(['x:1', 'available', 5, 6]);
  });

  it('indexedPhotosQuery and fingerprintsQuery list a source', () => {
    const db = openMigrated();
    seedSource(db);
    seedPhoto(db, { id: '1', sourceId: 'p/1', fingerprint: '10:1' });
    seedPhoto(db, { id: '2', sourceId: 'p/2', status: 'missing' });
    seedPhoto(db, { id: '3', sourceId: 'p/3', deletedAt: 1 });
    expect(rows(db, indexedPhotosQuery(builder, 'src'))).toEqual([
      ['p/1', 'available'],
      ['p/2', 'missing'],
    ]);
    expect(rows(db, fingerprintsQuery(builder, 'src'))).toEqual([['p/1', '10:1']]);
  });

  it('setPhotoStatusQuery changes only the named ids of the source', () => {
    const db = openMigrated();
    seedSource(db);
    seedPhoto(db, { id: '1', sourceId: 'p/1' });
    seedPhoto(db, { id: '2', sourceId: 'p/2' });
    run(
      db,
      setPhotoStatusQuery(builder, {
        dataSourceId: 'src',
        sourceIds: ['p/2'],
        status: 'missing',
        now: 7,
      }),
    );
    expect(
      db.prepare('SELECT id, source_status, updated_at FROM photo_records ORDER BY id').all(),
    ).toEqual([
      { id: '1', source_status: 'available', updated_at: 0 },
      { id: '2', source_status: 'missing', updated_at: 7 },
    ]);
  });

  it('revokes and restores a source without touching deleted originals', () => {
    const db = openMigrated();
    seedSource(db, 'src', 'folder');
    seedPhoto(db, { id: '1' });
    seedPhoto(db, { id: '2', status: 'missing' });
    for (const q of setSourceAccessQueries(builder, { sourceId: 'src', access: 'revoked', now: 5 }))
      run(db, q);
    expect(db.prepare('SELECT access_state FROM sources').get()).toEqual({
      access_state: 'revoked',
    });
    expect(db.prepare('SELECT id, source_status FROM photo_records ORDER BY id').all()).toEqual([
      { id: '1', source_status: 'noAccess' },
      { id: '2', source_status: 'missing' }, // stays deleted
    ]);
    for (const q of setSourceAccessQueries(builder, { sourceId: 'src', access: 'ok', now: 6 }))
      run(db, q);
    expect(db.prepare('SELECT access_state FROM sources').get()).toEqual({ access_state: 'ok' });
    expect(db.prepare('SELECT id, source_status FROM photo_records ORDER BY id').all()).toEqual([
      { id: '1', source_status: 'available' },
      { id: '2', source_status: 'missing' },
    ]);
    expect(ids(db.prepare('SELECT id FROM photo_records').all() as { id: unknown }[])).toHaveLength(
      2,
    ); // index kept
  });
});

describe('scan runs', () => {
  const insert = (
    db: ReturnType<typeof openMigrated>,
    id: string,
    kind: 'full' | 'incremental',
    finishedAt: number,
    status: 'succeeded' | 'failed' = 'succeeded',
  ) =>
    run(
      db,
      insertScanRunQuery(builder, {
        id,
        kind,
        trigger: 'auto',
        status,
        startedAt: finishedAt - 1,
        finishedAt,
        addedCount: 6,
        removedCount: 3,
        changedCount: 1,
      }),
    );

  it('returns the latest successful run, optionally of one kind', () => {
    const db = openMigrated();
    insert(db, 'a', 'full', 10);
    insert(db, 'b', 'incremental', 20);
    insert(db, 'c', 'incremental', 30, 'failed');
    insert(db, 'd', 'full', 40);
    const latest = (kind?: 'full' | 'incremental') =>
      rows(db, lastScanRunQuery(builder, kind)).map((r) => r[0]);
    expect(latest()).toEqual(['d']);
    expect(latest('incremental')).toEqual(['b']);
    expect(rows(db, lastScanRunQuery(builder, 'incremental'))[0]).toEqual(
      expect.arrayContaining([6, 3, 1]),
    );
  });

  it('prunes old runs', () => {
    const db = openMigrated();
    for (let i = 1; i <= 5; i++) insert(db, `r${i}`, 'incremental', i * 10);
    run(db, pruneScanRunsQuery(builder, 2));
    expect(db.prepare('SELECT id FROM scan_runs ORDER BY finished_at').all()).toEqual([
      { id: 'r4' },
      { id: 'r5' },
    ]);
  });
});
