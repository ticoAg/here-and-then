import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { photoRecords, replicaWorkSql } from '../src';
import { builder } from './helpers';

// Applies the generated migrations to a real SQLite engine, in journal order.
function openMigrated() {
  const dir = join(import.meta.dirname, '../drizzle');
  const journal = JSON.parse(readFileSync(join(dir, 'meta/_journal.json'), 'utf8')) as {
    entries: { tag: string }[];
  };
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  for (const { tag } of journal.entries) {
    for (const stmt of readFileSync(join(dir, `${tag}.sql`), 'utf8').split(
      '--> statement-breakpoint',
    )) {
      db.exec(stmt);
    }
  }
  return db;
}

const now = 1_760_000_000_000;
const insertSource = (db: DatabaseSync, id = 's1') =>
  db
    .prepare(
      "INSERT INTO sources (id, kind, name, updated_at) VALUES (?, 'mediastore', 'Gallery', ?)",
    )
    .run(id, now);
const insertPhoto = (db: DatabaseSync, id: string, sourceId: string) =>
  db
    .prepare(
      "INSERT INTO photo_records (id, data_source_id, source_kind, source_id, updated_at) VALUES (?, 's1', 'mediastore', ?, ?)",
    )
    .run(id, sourceId, now);
const insertTrip = (
  db: DatabaseSync,
  id: string,
  status: string,
  deletedAt: number | null = null,
) =>
  db
    .prepare('INSERT INTO trips (id, name, status, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?)')
    .run(id, id, status, now, deletedAt);

describe('db migrations', () => {
  it('create all tables', () => {
    const db = openMigrated();
    const names = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
      .all()
      .map((r) => r.name);
    expect(names).toEqual(
      expect.arrayContaining([
        'sources',
        'photo_records',
        'trips',
        'notes',
        'pois',
        'events',
        'scan_runs',
        'app_settings',
        'note_photos',
        'track_points',
        'trip_suggestions',
        'pois_fts',
      ]),
    );
  });

  it('apply defaults for a minimal photo record', () => {
    const db = openMigrated();
    insertSource(db);
    insertPhoto(db, 'p1', 'external_primary:1');
    expect(
      db.prepare('SELECT source_status, storage_state, lat, heading_deg FROM photo_records').get(),
    ).toEqual({
      source_status: 'available',
      storage_state: 'localOnly',
      lat: null,
      heading_deg: null,
    });
  });

  it('reject a duplicate source reference', () => {
    const db = openMigrated();
    insertSource(db);
    insertPhoto(db, 'p1', 'external_primary:1');
    expect(() => insertPhoto(db, 'p2', 'external_primary:1')).toThrow(/UNIQUE/);
    expect(() => insertPhoto(db, 'p3', 'external_primary:2')).not.toThrow();
  });

  it('enforce foreign keys', () => {
    const db = openMigrated();
    expect(() => insertPhoto(db, 'p1', 'external_primary:1')).toThrow(/FOREIGN KEY/);
  });

  it('allow at most one active trip, ignoring ended and deleted trips', () => {
    const db = openMigrated();
    insertTrip(db, 't1', 'active');
    insertTrip(db, 't2', 'ended');
    insertTrip(db, 't3', 'ended');
    insertTrip(db, 't4', 'active', now);
    expect(() => insertTrip(db, 't5', 'active')).toThrow(/UNIQUE/);
  });

  it('default the M1 columns: access ok, heading not reviewed, no correction', () => {
    const db = openMigrated();
    insertSource(db);
    insertPhoto(db, 'p1', 'external_primary:1');
    expect(db.prepare('SELECT access_state, grant_ref, display_path FROM sources').get()).toEqual({
      access_state: 'ok',
      grant_ref: null,
      display_path: null,
    });
    expect(
      db
        .prepare(
          'SELECT heading_reviewed, corrected_place_name, fingerprint, corrected_lat FROM photo_records',
        )
        .get(),
    ).toEqual({
      heading_reviewed: 0,
      corrected_place_name: null,
      fingerprint: null,
      corrected_lat: null,
    });
  });

  it('identify a folder source by its grant and allow many sources without one', () => {
    const db = openMigrated();
    const add = (id: string, grant: string | null) =>
      db
        .prepare(
          "INSERT INTO sources (id, kind, name, grant_ref, updated_at) VALUES (?, 'folder', 'F', ?, 0)",
        )
        .run(id, grant);
    add('a', 'tree://one');
    add('b', null);
    add('c', null);
    expect(() => add('d', 'tree://one')).toThrow(/UNIQUE/);
  });

  it('default the M3 columns: no replica, never published, no owner', () => {
    const db = openMigrated();
    insertSource(db);
    insertPhoto(db, 'p1', 'external_primary:1');
    expect(
      db
        .prepare(
          `SELECT replica_state, replica_quality, replica_bytes, replica_error, replica_attempts,
                  public_location, public_heading, public_time, public_device, public_size,
                  published_at FROM photo_records`,
        )
        .get(),
    ).toEqual({
      replica_state: 'none',
      replica_quality: null,
      replica_bytes: null,
      replica_error: null,
      replica_attempts: 0,
      public_location: null,
      public_heading: null,
      public_time: null,
      public_device: null,
      public_size: null,
      published_at: null,
    });
  });

  it('create the privacy zone table and the Cloud indexes', () => {
    const db = openMigrated();
    db.prepare(
      "INSERT INTO privacy_zones (id, name, lat, lng, radius_m, updated_at) VALUES ('z', '家', 34.05, -118.25, 500, ?)",
    ).run(now);
    expect(db.prepare('SELECT kind, owner_id, deleted_at FROM privacy_zones').get()).toEqual({
      kind: 'other',
      owner_id: null,
      deleted_at: null,
    });
    const indexes = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'photo_records'")
      .all()
      .map((r) => r.name);
    expect(indexes).toEqual(
      expect.arrayContaining([
        'photo_records_storage_state',
        'photo_records_updated',
        'photo_records_replica_queue',
      ]),
    );
  });

  it('keep the upload queue index to photos with work to do', () => {
    const db = openMigrated();
    insertSource(db);
    for (const [i, state] of [
      'none',
      'pendingUpload',
      'uploaded',
      'pendingDelete',
      'failed',
    ].entries()) {
      insertPhoto(db, `p${i}`, `external_primary:${i}`);
      db.prepare('UPDATE photo_records SET replica_state = ? WHERE id = ?').run(state, `p${i}`);
    }
    const { sql, params } = builder
      .select({ id: photoRecords.id })
      .from(photoRecords)
      .where(and(replicaWorkSql, eq(photoRecords.replicaState, 'pendingUpload')))
      .orderBy(photoRecords.updatedAt)
      .toSQL();
    const plan = db
      .prepare(`EXPLAIN QUERY PLAN ${sql}`)
      .all(...(params as SQLInputValue[]))
      .map((r) => String(r.detail))
      .join(' ');
    expect(plan).toContain('photo_records_replica_queue');
  });
});
