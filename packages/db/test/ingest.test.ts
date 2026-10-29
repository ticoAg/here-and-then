import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { drizzle } from 'drizzle-orm/sqlite-proxy';
import { describe, expect, it } from 'vitest';
import { INGEST_CHUNK_SIZE, libraryStatsQuery, upsertPhotosQuery, type IngestPhoto } from '../src';

// A proxy driver that never executes: it only builds SQL, which is then run on node:sqlite.
const builder = drizzle(async () => ({ rows: [] }));

function openMigrated() {
  const dir = join(import.meta.dirname, '../drizzle');
  const journal = JSON.parse(readFileSync(join(dir, 'meta/_journal.json'), 'utf8')) as {
    entries: { tag: string }[];
  };
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  for (const { tag } of journal.entries) {
    for (const s of readFileSync(join(dir, `${tag}.sql`), 'utf8').split(
      '--> statement-breakpoint',
    )) {
      db.exec(s);
    }
  }
  db.prepare(
    "INSERT INTO sources (id, kind, name, updated_at) VALUES ('src', 'mediastore', 'G', 0)",
  ).run();
  return db;
}

const run = (db: DatabaseSync, q: { toSQL(): { sql: string; params: unknown[] } }) => {
  const { sql, params } = q.toSQL();
  return db.prepare(sql).run(...(params as SQLInputValue[]));
};

const photo = (n: number, patch: Partial<IngestPhoto> = {}): IngestPhoto => ({
  sourceKind: 'mediastore',
  sourceId: `external_primary:${n}`,
  lat: 35 + n / 1000,
  lng: 139,
  headingDeg: 90,
  takenAt: 1_700_000_000_000 + n,
  takenOffsetMin: 540,
  make: 'Google',
  model: 'Pixel',
  focalLengthMm: 4.4,
  width: 4000,
  height: 3000,
  orientation: 1,
  fingerprint: null,
  ...patch,
});

let seq = 0;
const newId = () => `id-${++seq}`;
const upsert = (db: DatabaseSync, photos: IngestPhoto[], now: number) =>
  run(db, upsertPhotosQuery(builder, { dataSourceId: 'src', photos, now, newId }));

describe('upsertPhotosQuery', () => {
  it('inserts new photos', () => {
    const db = openMigrated();
    upsert(db, [photo(1), photo(2, { lat: null, lng: null, headingDeg: null })], 100);
    expect(db.prepare('SELECT COUNT(*) AS n FROM photo_records').get()).toEqual({ n: 2 });
    expect(
      db
        .prepare(
          "SELECT lat, heading_deg, updated_at FROM photo_records WHERE source_id = 'external_primary:2'",
        )
        .get(),
    ).toEqual({ lat: null, heading_deg: null, updated_at: 100 });
  });

  it('refreshes metadata on conflict but keeps id, corrections, storage state and event link', () => {
    const db = openMigrated();
    upsert(db, [photo(1)], 100);
    const originalId = (db.prepare('SELECT id FROM photo_records').get() as { id: string }).id;
    db.prepare(
      "UPDATE photo_records SET corrected_lat = 1.5, corrected_lng = 2.5, corrected_heading_deg = 10, storage_state = 'cloudPrivate'",
    ).run();
    upsert(db, [photo(1, { lat: 36, headingDeg: 180 })], 200);
    const row = db.prepare('SELECT * FROM photo_records').get()!;
    expect(row).toMatchObject({
      lat: 36,
      heading_deg: 180,
      updated_at: 200,
      corrected_lat: 1.5,
      corrected_lng: 2.5,
      corrected_heading_deg: 10,
      storage_state: 'cloudPrivate',
    });
    expect(db.prepare('SELECT COUNT(*) AS n FROM photo_records').get()).toEqual({ n: 1 });
    expect(row.id).toBe(originalId);
  });

  it('revives a soft-deleted or missing photo that reappears', () => {
    const db = openMigrated();
    upsert(db, [photo(1)], 100);
    db.prepare("UPDATE photo_records SET deleted_at = 150, source_status = 'missing'").run();
    upsert(db, [photo(1)], 200);
    expect(db.prepare('SELECT deleted_at, source_status FROM photo_records').get()).toEqual({
      deleted_at: null,
      source_status: 'available',
    });
  });

  it('stays under the SQLite variable limit for a full chunk', () => {
    const photos = Array.from({ length: INGEST_CHUNK_SIZE }, (_, i) => photo(i));
    const { params } = upsertPhotosQuery(builder, {
      dataSourceId: 'src',
      photos,
      now: 1,
      newId,
    }).toSQL();
    expect(params.length).toBeLessThanOrEqual(999);
    // 22 binds per row plus the two in the conflict clause: the number the comment on the chunk size states.
    expect(params.length).toBe(INGEST_CHUNK_SIZE * 22 + 2);
    expect(() => upsert(openMigrated(), photos, 1)).not.toThrow();
  });
});

describe('libraryStatsQuery', () => {
  it('counts totals, GPS, heading and no-GPS over available records only', () => {
    const db = openMigrated();
    upsert(
      db,
      [
        photo(1),
        photo(2, { headingDeg: null }),
        photo(3, { lat: null, lng: null, headingDeg: null }),
        photo(4, { lat: null, lng: null }),
        photo(5),
      ],
      100,
    );
    db.prepare(
      "UPDATE photo_records SET source_status = 'missing' WHERE source_id = 'external_primary:5'",
    ).run();
    const { sql, params } = libraryStatsQuery(builder).toSQL();
    // drizzle selects by position, so compare values in select order.
    const row = db.prepare(sql).get(...(params as SQLInputValue[]));
    expect(Object.values(row ?? {})).toEqual([4, 2, 2, 2]); // total, GPS, heading, no GPS
  });
});

describe('upsertPhotosQuery: fingerprint', () => {
  it('stores the fingerprint and refreshes it on conflict', () => {
    const db = openMigrated();
    upsert(db, [photo(1, { fingerprint: '100:1' })], 100);
    upsert(db, [photo(1, { fingerprint: '120:2' })], 200);
    expect(db.prepare('SELECT fingerprint FROM photo_records').get()).toEqual({
      fingerprint: '120:2',
    });
  });

  it('keeps the place name and heading review mark of a corrected photo', () => {
    const db = openMigrated();
    upsert(db, [photo(1)], 100);
    db.prepare(
      "UPDATE photo_records SET corrected_place_name = 'Home', heading_reviewed = 1",
    ).run();
    upsert(db, [photo(1, { lat: 1 })], 200);
    expect(
      db
        .prepare('SELECT corrected_place_name AS p, heading_reviewed AS h FROM photo_records')
        .get(),
    ).toEqual({ p: 'Home', h: 1 });
  });
});
