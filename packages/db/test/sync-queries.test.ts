import type { DatabaseSync } from 'node:sqlite';
import type { SyncPhotoRow, SyncPrivacyZoneRow } from '@hereandthen/core';
import { describe, expect, it } from 'vitest';
import {
  applyRemotePhotos,
  applyRemoteZones,
  autoSyncCandidatesQuery,
  claimUnownedForSync,
  enforcePrivacyZones,
  markReplicaUploaded,
  photosToPushQuery,
  privacyZonesToPushQuery,
  recordReplicaFailure,
  replicaCountsQuery,
  replicaJobsQuery,
  retryFailedReplicas,
  settleReplicaDeletes,
  toSyncPhotoRow,
  uuidV7Floor,
} from '../src';
import { openMigrated, seedPhoto, seedSource, syncDb } from './helpers';

type Row = Record<string, unknown>;
const read = (db: DatabaseSync, id: string) =>
  db.prepare('SELECT * FROM photo_records WHERE id = ?').get(id) as Row;
const readZone = (db: DatabaseSync, id: string) =>
  db.prepare('SELECT * FROM privacy_zones WHERE id = ?').get(id) as Row | undefined;

const ME = 'user-me';
const OTHER = 'user-other';

type Seed = {
  owner?: string | null;
  storage?: string;
  replica?: string;
  updatedAt?: number;
  status?: string;
  deletedAt?: number | null;
  quality?: string | null;
  attempts?: number;
};

function seed(db: DatabaseSync, id: string, o: Seed = {}) {
  seedPhoto(db, { id, lat: 35.68, lng: 139.76, status: o.status, deletedAt: o.deletedAt ?? null });
  db.prepare(
    `UPDATE photo_records SET owner_id = ?, storage_state = ?, replica_state = ?, updated_at = ?,
       replica_quality = ?, replica_attempts = ? WHERE id = ?`,
  ).run(
    o.owner === undefined ? ME : o.owner,
    o.storage ?? 'cloudPrivate',
    o.replica ?? 'uploaded',
    o.updatedAt ?? 1000,
    o.quality ?? null,
    o.attempts ?? 0,
    id,
  );
}

function seedZone(
  db: DatabaseSync,
  id: string,
  o: { owner?: string | null; updatedAt?: number; deletedAt?: number | null } = {},
) {
  db.prepare(
    `INSERT INTO privacy_zones (id, name, kind, lat, lng, radius_m, owner_id, updated_at, deleted_at)
     VALUES (?, '家', 'home', 35.68, 139.76, 300, ?, ?, ?)`,
  ).run(id, o.owner === undefined ? ME : o.owner, o.updatedAt ?? 1000, o.deletedAt ?? null);
}

const setup = () => {
  const db = openMigrated();
  seedSource(db);
  return { db, exec: syncDb(db) };
};

/** The row of a stored photo as the wire carries it. */
function wire(db: DatabaseSync, id: string, over: Partial<SyncPhotoRow> = {}): SyncPhotoRow {
  const raw = read(db, id);
  const camel = Object.fromEntries(
    Object.entries(raw).map(([k, v]) => [
      k.replace(/_([a-z])/g, (_, ch: string) => ch.toUpperCase()),
      v,
    ]),
  );
  const record = {
    ...camel,
    headingReviewed: Boolean(raw.heading_reviewed),
  } as unknown as Parameters<typeof toSyncPhotoRow>[0];
  return { ...toSyncPhotoRow(record), ...over };
}

describe('claimUnownedForSync', () => {
  it('gives unowned photos and zones to the user, bumps only Cloud ones, leaves others alone', () => {
    const { db, exec } = setup();
    seed(db, 'cloud', { owner: null, updatedAt: 10 });
    seed(db, 'local', { owner: null, storage: 'localOnly', replica: 'none', updatedAt: 10 });
    seed(db, 'theirs', { owner: OTHER, updatedAt: 10 });
    seed(db, 'future', { owner: null, updatedAt: 99_999 });
    seedZone(db, 'zone', { owner: null, updatedAt: 10 });
    seedZone(db, 'their-zone', { owner: OTHER, updatedAt: 10 });

    expect(claimUnownedForSync(exec, ME, 5000)).toEqual({ photos: 3, privacyZones: 1 });
    expect(read(db, 'cloud')).toMatchObject({ owner_id: ME, updated_at: 5000 });
    expect(read(db, 'local')).toMatchObject({ owner_id: ME, updated_at: 10 });
    expect(read(db, 'future')).toMatchObject({ owner_id: ME, updated_at: 99_999 });
    expect(read(db, 'theirs')).toMatchObject({ owner_id: OTHER, updated_at: 10 });
    expect(readZone(db, 'zone')).toMatchObject({ owner_id: ME, updated_at: 5000 });
    expect(readZone(db, 'their-zone')).toMatchObject({ owner_id: OTHER, updated_at: 10 });
    expect(claimUnownedForSync(exec, ME, 6000)).toEqual({ photos: 0, privacyZones: 0 });
  });
});

describe('what to push', () => {
  it('selects the user Cloud photos changed after the cursor, plus pending deletions', () => {
    const { db, exec } = setup();
    seed(db, 'old', { updatedAt: 100 });
    seed(db, 'new', { updatedAt: 300 });
    seed(db, 'theirs', { owner: OTHER, updatedAt: 300 });
    seed(db, 'local', { storage: 'localOnly', replica: 'none', updatedAt: 300 });
    seed(db, 'deleting', { storage: 'localOnly', replica: 'pendingDelete', updatedAt: 400 });
    seed(db, 'removed', { deletedAt: 5, updatedAt: 500 });
    const ids = (after: { updatedAt: number; id: string | null }) =>
      photosToPushQuery(exec, { ownerId: ME, after, limit: 50 })
        .all()
        .map((r) => r.id);
    expect(ids({ updatedAt: 0, id: null })).toEqual(['old', 'new', 'deleting', 'removed']);
    expect(ids({ updatedAt: 100, id: null })).toEqual(['new', 'deleting', 'removed']);
  });

  it('pages through rows that share an updated_at without skipping any', () => {
    const { db, exec } = setup();
    for (const id of ['a', 'b', 'c', 'd', 'e']) seed(db, id, { updatedAt: 700 });
    seed(db, 'f', { updatedAt: 800 });
    const seen: string[] = [];
    let after: { updatedAt: number; id: string | null } = { updatedAt: 0, id: null };
    for (;;) {
      const page = photosToPushQuery(exec, { ownerId: ME, after, limit: 2 }).all();
      if (page.length === 0) break;
      seen.push(...page.map((r) => r.id));
      const last = page[page.length - 1]!;
      after = { updatedAt: last.updatedAt, id: last.id };
    }
    expect(seen).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
  });

  it('includes deleted zones and leaves out the zones of other users', () => {
    const { db, exec } = setup();
    seedZone(db, 'z1', { updatedAt: 100 });
    seedZone(db, 'z2', { updatedAt: 200, deletedAt: 200 });
    seedZone(db, 'z3', { owner: OTHER, updatedAt: 300 });
    const zones = privacyZonesToPushQuery(exec, {
      ownerId: ME,
      after: { updatedAt: 0, id: null },
      limit: 10,
    }).all();
    expect(zones.map((z) => z.id)).toEqual(['z1', 'z2']);
    const afterFirst = privacyZonesToPushQuery(exec, {
      ownerId: ME,
      after: { updatedAt: 100, id: null },
      limit: 10,
    }).all();
    expect(afterFirst.map((z) => z.id)).toEqual(['z2']);
  });

  it('settles a replica deletion only for the version that was pushed', () => {
    const { db, exec } = setup();
    seed(db, 'a', {
      storage: 'localOnly',
      replica: 'pendingDelete',
      updatedAt: 500,
      quality: 'original',
    });
    seed(db, 'b', { storage: 'localOnly', replica: 'pendingDelete', updatedAt: 600 });
    seed(db, 'c', { storage: 'cloudPrivate', replica: 'pendingUpload', updatedAt: 700 });
    db.prepare(
      "UPDATE photo_records SET replica_bytes = 99, replica_error = 'x' WHERE id = 'a'",
    ).run();
    const settled = settleReplicaDeletes(exec, [
      { id: 'a', updatedAt: 500 },
      { id: 'b', updatedAt: 599 }, // changed since the push
      { id: 'c', updatedAt: 700 }, // not a deletion any more
    ]);
    expect(settled).toBe(1);
    expect(read(db, 'a')).toMatchObject({
      replica_state: 'none',
      replica_quality: null,
      replica_bytes: null,
      replica_error: null,
      updated_at: 500,
    });
    expect(read(db, 'b').replica_state).toBe('pendingDelete');
    expect(read(db, 'c').replica_state).toBe('pendingUpload');
  });
});

describe('applyRemotePhotos', () => {
  it('applies a newer server row, ignores older, identical, unknown and foreign rows', () => {
    const { db, exec } = setup();
    seed(db, 'newer', { updatedAt: 1000 });
    seed(db, 'older', { updatedAt: 1000 });
    seed(db, 'same', { updatedAt: 1000 });
    seed(db, 'foreign', { owner: OTHER, updatedAt: 1000 });
    const rows = [
      wire(db, 'newer', { correctedPlaceName: 'server', updatedAt: 2000 }),
      wire(db, 'older', { correctedPlaceName: 'server', updatedAt: 500 }),
      wire(db, 'same'),
      wire(db, 'foreign', { correctedPlaceName: 'server', updatedAt: 2000 }),
      wire(db, 'same', { id: 'unknown', correctedPlaceName: 'server', updatedAt: 2000 }),
    ];
    const changed = applyRemotePhotos(exec, ME, rows);
    expect(changed).toEqual(['newer']);
    expect(read(db, 'newer')).toMatchObject({ corrected_place_name: 'server', updated_at: 2000 });
    expect(read(db, 'older')).toMatchObject({ corrected_place_name: null, updated_at: 1000 });
    expect(read(db, 'foreign')).toMatchObject({ corrected_place_name: null, updated_at: 1000 });
    expect(db.prepare("SELECT 1 FROM photo_records WHERE id = 'unknown'").get()).toBeUndefined();
  });

  it('never touches the source reference and keeps the device-only bookkeeping unless the replica changes', () => {
    const { db, exec } = setup();
    seed(db, 'a', { replica: 'pendingUpload', attempts: 3, updatedAt: 1000 });
    db.prepare("UPDATE photo_records SET replica_error = 'boom' WHERE id = 'a'").run();
    const before = read(db, 'a');

    applyRemotePhotos(exec, ME, [wire(db, 'a', { headingReviewed: true, updatedAt: 2000 })]);
    expect(read(db, 'a')).toMatchObject({
      heading_reviewed: 1,
      replica_attempts: 3,
      replica_error: 'boom',
      source_id: before.source_id,
      source_kind: before.source_kind,
      fingerprint: before.fingerprint,
      data_source_id: before.data_source_id,
    });

    applyRemotePhotos(exec, ME, [
      wire(db, 'a', {
        replicaState: 'uploaded',
        replicaQuality: 'original',
        replicaBytes: 5,
        updatedAt: 3000,
      }),
    ]);
    expect(read(db, 'a')).toMatchObject({
      replica_state: 'uploaded',
      replica_bytes: 5,
      replica_attempts: 0,
      replica_error: null,
    });
  });

  it('lets the server row win a tie the same way on both sides', () => {
    const { db, exec } = setup();
    seed(db, 'tie', { updatedAt: 1000 });
    // Same updatedAt, different content: the higher canonical JSON wins, deleted rows beat live ones.
    const deleted = wire(db, 'tie', { deletedAt: 1000 });
    expect(applyRemotePhotos(exec, ME, [deleted])).toEqual(['tie']);
    expect(read(db, 'tie').deleted_at).toBe(1000);
  });
});

describe('applyRemoteZones', () => {
  const remote = (id: string, over: Partial<SyncPrivacyZoneRow> = {}): SyncPrivacyZoneRow => ({
    id,
    name: 'server',
    kind: 'work',
    lat: 35.7,
    lng: 139.8,
    radiusM: 400,
    updatedAt: 2000,
    deletedAt: null,
    ...over,
  });

  it('inserts unknown zones, updates older ones, skips deleted unknowns and foreign zones', () => {
    const { db, exec } = setup();
    seedZone(db, 'old', { updatedAt: 1000 });
    seedZone(db, 'newer-local', { updatedAt: 3000 });
    seedZone(db, 'foreign', { owner: OTHER, updatedAt: 1000 });
    const changed = applyRemoteZones(exec, ME, [
      remote('fresh'),
      remote('old'),
      remote('newer-local'),
      remote('foreign'),
      remote('gone', { deletedAt: 2000 }),
      remote('old-deleted', { deletedAt: 2000 }),
    ]);
    expect(changed).toBe(2);
    expect(readZone(db, 'fresh')).toMatchObject({ owner_id: ME, name: 'server', kind: 'work' });
    expect(readZone(db, 'old')).toMatchObject({ name: 'server', radius_m: 400, updated_at: 2000 });
    expect(readZone(db, 'newer-local')).toMatchObject({ name: '家' });
    expect(readZone(db, 'foreign')).toMatchObject({ name: '家', owner_id: OTHER });
    expect(readZone(db, 'gone')).toBeUndefined();
  });

  it('is followed by enforcePrivacyZones: a public photo in a pulled zone becomes private', () => {
    const { db, exec } = setup();
    seed(db, 'pub', { storage: 'cloudPublic', replica: 'uploaded', updatedAt: 1000 });
    applyRemoteZones(exec, ME, [remote('home', { lat: 35.68, lng: 139.76, radiusM: 300 })]);
    const zones = db.prepare('SELECT lat, lng, radius_m AS radiusM FROM privacy_zones').all() as {
      lat: number;
      lng: number;
      radiusM: number;
    }[];
    expect(enforcePrivacyZones(exec, zones, 4000)).toBe(1);
    expect(read(db, 'pub')).toMatchObject({
      storage_state: 'cloudPrivate',
      replica_state: 'uploaded',
      updated_at: 4000,
    });
  });
});

describe('the replica upload queue', () => {
  it('lists the waiting photos of the user, oldest first, without the ones that no longer want it', () => {
    const { db, exec } = setup();
    seed(db, 'b', { replica: 'pendingUpload', updatedAt: 200, quality: 'original' });
    seed(db, 'a', { replica: 'pendingUpload', updatedAt: 100, quality: 'long2048' });
    seed(db, 'done', { replica: 'uploaded' });
    seed(db, 'failed', { replica: 'failed' });
    seed(db, 'theirs', { replica: 'pendingUpload', owner: OTHER });
    seed(db, 'local', { storage: 'localOnly', replica: 'pendingUpload' });
    seed(db, 'removed', { replica: 'pendingUpload', deletedAt: 9 });
    const jobs = replicaJobsQuery(exec, { ownerId: ME, limit: 10 }).all();
    expect(jobs.map((j) => j.id)).toEqual(['a', 'b']);
    expect(jobs[0]).toMatchObject({
      replicaQuality: 'long2048',
      sourceStatus: 'available',
      width: null,
    });
    expect(replicaJobsQuery(exec, { ownerId: ME, limit: 1 }).all()).toHaveLength(1);
  });

  it('continues after a position, so a scan over skipped photos does not start over', () => {
    const { db, exec } = setup();
    seed(db, 'a', { replica: 'pendingUpload', updatedAt: 100 });
    seed(db, 'b', { replica: 'pendingUpload', updatedAt: 100 });
    seed(db, 'c', { replica: 'pendingUpload', updatedAt: 200 });
    seed(db, 'd', { replica: 'pendingUpload', updatedAt: 300 });
    const ids = (after?: { updatedAt: number; id: string }) =>
      replicaJobsQuery(exec, { ownerId: ME, limit: 2, after })
        .all()
        .map((j) => j.id);
    expect(ids()).toEqual(['a', 'b']);
    expect(ids({ updatedAt: 100, id: 'a' })).toEqual(['b', 'c']);
    expect(ids({ updatedAt: 100, id: 'b' })).toEqual(['c', 'd']);
    expect(ids({ updatedAt: 300, id: 'd' })).toEqual([]);
  });

  it('marks a photo uploaded only while it still wants the replica', () => {
    const { db, exec } = setup();
    seed(db, 'a', { replica: 'pendingUpload', attempts: 2 });
    seed(db, 'moved', { storage: 'localOnly', replica: 'pendingDelete' });
    expect(markReplicaUploaded(exec, { id: 'a', quality: 'long2048', bytes: 321 })).toBe(true);
    expect(read(db, 'a')).toMatchObject({
      replica_state: 'uploaded',
      replica_quality: 'long2048',
      replica_bytes: 321,
      replica_attempts: 0,
    });
    // A second call (a pulled row came first) is fine; a photo that turned local only is not touched.
    expect(markReplicaUploaded(exec, { id: 'a', quality: 'long2048', bytes: 321 })).toBe(true);
    expect(markReplicaUploaded(exec, { id: 'moved', quality: 'original', bytes: 1 })).toBe(false);
    expect(read(db, 'moved').replica_state).toBe('pendingDelete');
  });

  it('counts transient failures but keeps the photo queued', () => {
    const { db, exec } = setup();
    seed(db, 'a', { replica: 'pendingUpload' });
    for (let i = 1; i <= 8; i++) {
      expect(recordReplicaFailure(exec, { id: 'a', error: `net ${i}`, kind: 'transient' })).toEqual(
        { attempts: i, state: 'pendingUpload' },
      );
    }
    expect(read(db, 'a')).toMatchObject({
      replica_state: 'pendingUpload',
      replica_error: 'net 8',
      replica_attempts: 8,
    });
    // A refusal of the server gives up at once.
    expect(recordReplicaFailure(exec, { id: 'a', error: 'http413', kind: 'rejected' })?.state).toBe(
      'failed',
    );
    // No longer waiting: nothing to record.
    expect(recordReplicaFailure(exec, { id: 'a', error: 'x', kind: 'transient' })).toBeNull();
  });

  it('fails a photo whose original is unavailable at once', () => {
    const { db, exec } = setup();
    seed(db, 'a', { replica: 'pendingUpload' });
    recordReplicaFailure(exec, { id: 'a', error: 'originalMissing', kind: 'unavailable' });
    expect(read(db, 'a')).toMatchObject({
      replica_state: 'failed',
      replica_error: 'originalMissing',
      replica_attempts: 1,
    });
  });

  it('retries failed photos, all or by id, with a fresh count', () => {
    const { db, exec } = setup();
    seed(db, 'a', { replica: 'failed', attempts: 5 });
    seed(db, 'b', { replica: 'failed', attempts: 5 });
    seed(db, 'c', { replica: 'failed', owner: OTHER });
    seed(db, 'd', { storage: 'localOnly', replica: 'failed' });
    db.prepare("UPDATE photo_records SET replica_error = 'x'").run();
    expect(retryFailedReplicas(exec, { ownerId: ME, ids: ['a'], now: 9000 })).toBe(1);
    expect(read(db, 'a')).toMatchObject({
      replica_state: 'pendingUpload',
      replica_attempts: 0,
      replica_error: null,
      updated_at: 9000,
    });
    expect(retryFailedReplicas(exec, { ownerId: ME, now: 9500 })).toBe(1);
    expect(read(db, 'b')).toMatchObject({ replica_state: 'pendingUpload', updated_at: 9500 });
    expect(read(db, 'c').replica_state).toBe('failed');
    expect(read(db, 'd').replica_state).toBe('failed');
  });

  it('counts the work for the status', () => {
    const { db, exec } = setup();
    seed(db, 'a', { replica: 'pendingUpload' });
    seed(db, 'b', { replica: 'pendingUpload' });
    seed(db, 'c', { replica: 'failed' });
    seed(db, 'd', { storage: 'localOnly', replica: 'pendingDelete' });
    seed(db, 'e', { replica: 'uploaded' });
    seed(db, 'f', { replica: 'pendingUpload', owner: OTHER });
    expect(replicaCountsQuery(exec, ME).all()).toEqual([
      { pendingUpload: 2, failed: 1, pendingDelete: 1 },
    ]);
  });
});

describe('autoSyncCandidatesQuery', () => {
  it('takes local photos added since the scan started, whose original can be read', () => {
    const { db, exec } = setup();
    const floor = uuidV7Floor(1_800_000_000_000);
    const fresh = (n: number) =>
      `${floor.slice(0, 8)}-${floor.slice(9, 13)}-7${n}00-8000-000000000000`;
    seed(db, fresh(1), { owner: null, storage: 'localOnly', replica: 'none' });
    seed(db, fresh(2), { owner: null, storage: 'localOnly', replica: 'none', status: 'missing' });
    seed(db, fresh(3), { owner: null, storage: 'cloudPrivate', replica: 'pendingUpload' });
    seed(db, fresh(4), { owner: null, storage: 'localOnly', replica: 'none', deletedAt: 3 });
    seed(db, '0000aaaa-0000-7000-8000-000000000000', {
      owner: null,
      storage: 'localOnly',
      replica: 'none',
    });
    expect(autoSyncCandidatesQuery(exec, floor).all()).toEqual([{ id: fresh(1) }]);
  });
});
