import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { drizzle as drizzleExpo } from 'drizzle-orm/expo-sqlite/driver';
import { drizzle } from 'drizzle-orm/sqlite-proxy';
import type { SyncSqliteDb } from '../src/db-types';

/** A proxy driver that never executes: it only builds SQL, which is then run on node:sqlite. */
export const builder = drizzle(async () => ({ rows: [] })) as unknown as SyncSqliteDb;

type Buildable = { toSQL(): { sql: string; params: unknown[] } };

export function openMigrated() {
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
  return db;
}

/**
 * A real synchronous drizzle database over node:sqlite, shaped like the expo-sqlite driver the app
 * uses: `.run()`, `.all()`, `.get()` and `transaction` work and return at once. Use it for the
 * functions that execute statements themselves; use `builder` + `run`/`rows` for query builders.
 */
export function syncDb(db: DatabaseSync): SyncSqliteDb {
  const client = {
    prepareSync(sql: string) {
      const stmt = db.prepare(sql);
      return {
        executeSync(params: SQLInputValue[]) {
          const info = stmt.run(...params);
          return {
            changes: Number(info.changes),
            lastInsertRowId: Number(info.lastInsertRowid),
            getAllSync: () => {
              stmt.setReturnArrays(false);
              return stmt.all(...params);
            },
            getFirstSync: () => stmt.get(...params),
          };
        },
        executeForRawResultSync(params: SQLInputValue[]) {
          stmt.setReturnArrays(true);
          return { getAllSync: () => stmt.all(...params) };
        },
      };
    },
  };
  return drizzleExpo(client as never) as unknown as SyncSqliteDb;
}

export const all = (db: DatabaseSync, q: Buildable) => {
  const { sql, params } = q.toSQL();
  return db.prepare(sql).all(...(params as SQLInputValue[]));
};

export const run = (db: DatabaseSync, q: Buildable) => {
  const { sql, params } = q.toSQL();
  return db.prepare(sql).run(...(params as SQLInputValue[]));
};

/** Select queries address columns by position in drizzle; this reads rows as arrays. */
export const rows = (db: DatabaseSync, q: Buildable) => {
  const { sql, params } = q.toSQL();
  const stmt = db.prepare(sql);
  stmt.setReturnArrays(true);
  return stmt.all(...(params as SQLInputValue[])) as unknown as unknown[][];
};

export type PhotoSeed = {
  id: string;
  sourceId?: string;
  dataSourceId?: string;
  status?: string;
  lat?: number | null;
  lng?: number | null;
  heading?: number | null;
  correctedLat?: number | null;
  correctedLng?: number | null;
  correctedHeading?: number | null;
  placeName?: string | null;
  takenAt?: number | null;
  deletedAt?: number | null;
  fingerprint?: string | null;
};

export function seedSource(db: DatabaseSync, id = 'src', kind = 'mediastore') {
  db.prepare(
    "INSERT INTO sources (id, kind, name, access_state, updated_at) VALUES (?, ?, ?, 'ok', 0)",
  ).run(id, kind, id);
}

export function seedPhoto(db: DatabaseSync, p: PhotoSeed) {
  db.prepare(
    `INSERT INTO photo_records (id, data_source_id, source_kind, source_id, source_status, lat, lng,
       heading_deg, corrected_lat, corrected_lng, corrected_heading_deg, corrected_place_name,
       taken_at, deleted_at, fingerprint, updated_at)
     VALUES (?, ?, 'mediastore', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
  ).run(
    p.id,
    p.dataSourceId ?? 'src',
    p.sourceId ?? `external_primary:${p.id}`,
    p.status ?? 'available',
    p.lat ?? null,
    p.lng ?? null,
    p.heading ?? null,
    p.correctedLat ?? null,
    p.correctedLng ?? null,
    p.correctedHeading ?? null,
    p.placeName ?? null,
    p.takenAt ?? null,
    p.deletedAt ?? null,
    p.fingerprint ?? null,
  );
}
