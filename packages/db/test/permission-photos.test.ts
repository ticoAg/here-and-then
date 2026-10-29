import type { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { batchPhotosQuery, photoIdsByStorageQuery } from '../src';
import { builder, openMigrated, rows, seedPhoto, seedSource } from './helpers';

function seed(db: DatabaseSync, id: string, state: string, replica = 'none', takenAt = 0) {
  seedPhoto(db, { id, lat: 35.68, lng: 139.76, takenAt });
  db.prepare('UPDATE photo_records SET storage_state = ?, replica_state = ? WHERE id = ?').run(
    state,
    replica,
    id,
  );
}

// Select queries are read by position: id, sourceKind, sourceId, sourceStatus, takenAt,
// takenOffsetMin, lat, lng, headingDeg, placeName, storageState, replicaState.
const ID = 0;
const LAT = 6;
const LNG = 7;
const STORAGE = 10;
const REPLICA = 11;

describe('batchPhotosQuery', () => {
  it('lists photos newest first with their storage and replica state, without deleted ones', () => {
    const db = openMigrated();
    seedSource(db);
    seed(db, 'old', 'localOnly', 'none', 100);
    seed(db, 'new', 'cloudPublic', 'uploaded', 300);
    seed(db, 'mid', 'cloudPrivate', 'pendingUpload', 200);
    seedPhoto(db, { id: 'gone', deletedAt: 5, takenAt: 400 });
    const result = rows(db, batchPhotosQuery(builder));
    expect(result.map((r) => r[ID])).toEqual(['new', 'mid', 'old']);
    expect(result.map((r) => [r[STORAGE], r[REPLICA]])).toEqual([
      ['cloudPublic', 'uploaded'],
      ['cloudPrivate', 'pendingUpload'],
      ['localOnly', 'none'],
    ]);
  });

  it('uses the corrected position over the original', () => {
    const db = openMigrated();
    seedSource(db);
    seedPhoto(db, { id: 'a', lat: 1, lng: 2, correctedLat: 10, correctedLng: 20 });
    const [row] = rows(db, batchPhotosQuery(builder));
    expect([row?.[LAT], row?.[LNG]]).toEqual([10, 20]);
  });
});

describe('photoIdsByStorageQuery', () => {
  it('returns the ids of one state', () => {
    const db = openMigrated();
    seedSource(db);
    seed(db, 'a', 'cloudPublic', 'uploaded');
    seed(db, 'b', 'cloudPrivate', 'uploaded');
    seed(db, 'c', 'cloudPublic', 'uploaded');
    seedPhoto(db, { id: 'gone', deletedAt: 5 });
    db.prepare("UPDATE photo_records SET storage_state = 'cloudPublic' WHERE id = 'gone'").run();
    const ids = rows(db, photoIdsByStorageQuery(builder, 'cloudPublic'))
      .map((r) => r[0])
      .sort();
    expect(ids).toEqual(['a', 'c']);
  });
});
